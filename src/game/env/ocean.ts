// 海洋：依水深漸層（淺灘青綠→近岸青藍→遠海深藍）、雙層法線波紋、天空反射、太陽高光、岸邊白浪
import { Scene, Mesh, MeshBuilder, ShaderMaterial, Effect, RawTexture, Texture, Vector3, Vector4, Color3 } from '../bjs';
import { noise2 } from '../course';

Effect.ShadersStore['oceanVertexShader'] = `precision highp float;
attribute vec3 position; uniform mat4 world; uniform mat4 viewProjection; varying vec3 vW;
void main(){ vec4 w = world * vec4(position, 1.0); vW = w.xyz; gl_Position = viewProjection * w; }`;
Effect.ShadersStore['oceanFragmentShader'] = `precision highp float;
varying vec3 vW;
uniform vec3 camPos; uniform float time; uniform vec3 sunDir; uniform vec3 fogColor; uniform float fogDensity; uniform vec4 rect; uniform float detail;
uniform sampler2D depthTex; uniform sampler2D noiseTex;
uniform sampler2D wShallow; uniform sampler2D wNear; uniform sampler2D wOuter; uniform sampler2D wDeep; uniform sampler2D wSparkle;
// 兩層反向流動取樣平均，隱藏貼圖重複
vec3 flow(sampler2D t, vec2 p, float sc, vec2 g){ vec2 q = p / sc + g * 0.6; return (texture2D(t, q + vec2(time * 0.006, time * 0.004)).rgb + texture2D(t, q * 0.73 + vec2(0.37, 0.61) - vec2(time * 0.004, -time * 0.005)).rgb) * 0.5; }
void main(){
  vec2 uv = (vW.xz - rect.xy) / (rect.zw - rect.xy);
  float depth = 9.0;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) depth = texture2D(depthTex, uv).r * 12.0;
  vec2 p = vW.xz;
  vec4 a = texture2D(noiseTex, p * 0.018 + vec2(time * 0.011, time * 0.007));
  vec4 b = texture2D(noiseTex, p * 0.061 - vec2(time * 0.017, -time * 0.012));
  vec2 g = (a.xy - 0.5) * 0.55 + (b.xy - 0.5) * 0.35 * detail;
  vec3 n = normalize(vec3(g.x, 1.0, g.y));
  vec3 V = normalize(camPos - vW);
  float fres = pow(1.0 - max(dot(n, V), 0.0), 5.0);
  // 美術水面貼圖：淺灘 → 近岸 → 外海 → 深海（依水深混合）
  float distC = length(camPos.xz - vW.xz);
  vec3 col = flow(wShallow, p, 14.0, g);
  col = mix(col, flow(wNear, p, 18.0, g), smoothstep(0.3, 2.4, depth));
  col = mix(col, flow(wOuter, p, 26.0, g), smoothstep(2.4, 6.5, depth));
  col = mix(col, flow(wDeep, p, 40.0, g), smoothstep(7.0, 11.5, depth) * 0.85);
  // 遠距離使用大尺度取樣，避免重複紋理
  col = mix(col, flow(wOuter, p, 140.0, g * 0.3), smoothstep(250.0, 700.0, distC));
  // 波光：太陽方向的閃爍貼圖
  vec3 spk = texture2D(wSparkle, p / 22.0 + g + vec2(time * 0.01, 0.0)).rgb;
  float spkL = max(0.0, dot(spk, vec3(0.333)) - 0.62) * 2.6;
  vec3 r = reflect(-V, n);
  vec3 sky = mix(vec3(0.72, 0.89, 1.0), vec3(0.22, 0.52, 0.94), clamp(r.y * 2.2, 0.0, 1.0));
  col = mix(col, sky, clamp(fres * 0.6, 0.0, 0.7));
  vec3 H = normalize(normalize(sunDir) + V);
  float spec = pow(max(dot(n, H), 0.0), 260.0) * 2.6 + pow(max(dot(n, H), 0.0), 40.0) * 0.12;
  col += vec3(1.0, 0.97, 0.9) * spec;
  col += vec3(1.0, 0.98, 0.9) * spkL * (0.35 + pow(max(dot(n, H), 0.0), 8.0) * 1.2) * detail;
  // 岸邊白浪：淺水處的移動波帶 + 雜訊破碎
  float shore = 1.0 - smoothstep(0.0, 1.1, depth);
  float wave = smoothstep(0.6, 0.95, sin(depth * 6.0 - time * 1.4) * 0.5 + 0.5) * (1.0 - smoothstep(0.0, 1.6, depth));
  float fn = texture2D(noiseTex, p * 0.21 + vec2(time * 0.02, 0.0)).b;
  float foam = clamp(shore * 0.9 * smoothstep(0.3, 0.7, fn + shore * 0.5) + wave * smoothstep(0.35, 0.65, fn), 0.0, 1.0);
  col = mix(col, vec3(1.0), foam * 0.9);
  float alpha = mix(0.42, 0.95, smoothstep(0.0, 4.0, depth));
  alpha = max(alpha, foam * 0.95);
  float d = length(camPos - vW);
  float f = 1.0 - exp(-pow(d * fogDensity, 2.0));
  col = mix(col, fogColor, f); alpha = mix(alpha, 1.0, f);
  gl_FragColor = vec4(col, alpha);
}`;

export class Ocean {
  mesh: Mesh; mat: ShaderMaterial; t = 0;
  constructor(scene: Scene, depthData: Uint8Array, dw: number, dh: number, rect: [number, number, number, number], sunDir: Vector3, fogColor: Color3, fogDensity: number, detail: number) {
    const mesh = this.mesh = MeshBuilder.CreateGround('ocean', { width: 9000, height: 9000, subdivisions: 4 }, scene);
    mesh.position.set((rect[0] + rect[2]) / 2, 0, (rect[1] + rect[3]) / 2); mesh.isPickable = false;
    const dt = RawTexture.CreateLuminanceTexture(depthData, dw, dh, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    dt.wrapU = dt.wrapV = Texture.CLAMP_ADDRESSMODE;
    // 可平鋪雜訊（RG=法線梯度，B=泡沫）
    const N = 256, buf = new Uint8Array(N * N * 4);
    const tn = (x: number, y: number, s: number) => {
      const P = N / s; const fx = x / s, fy = y / s;
      const w = (u: number, v: number) => noise2(((u % P) + P) % P, ((v % P) + P) % P);
      const xi = Math.floor(fx), yi = Math.floor(fy), xf = fx - xi, yf = fy - yi;
      const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
      const a = w(xi, yi), b = w(xi + 1, yi), c = w(xi, yi + 1), d = w(xi + 1, yi + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
    const hgt = (x: number, y: number) => tn(x, y, 32) * 0.6 + tn(x + 50, y + 90, 16) * 0.3 + tn(x, y + 30, 8) * 0.1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4;
      const dx = hgt(x + 1, y) - hgt(x - 1, y), dy = hgt(x, y + 1) - hgt(x, y - 1);
      buf[o] = Math.max(0, Math.min(255, 128 + dx * 900)); buf[o + 1] = Math.max(0, Math.min(255, 128 + dy * 900));
      buf[o + 2] = tn(x, y, 8) * 255; buf[o + 3] = 255;
    }
    const nt = RawTexture.CreateRGBATexture(buf, N, N, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    nt.wrapU = nt.wrapV = Texture.WRAP_ADDRESSMODE;
    const m = this.mat = new ShaderMaterial('oceanMat', scene, { vertex: 'ocean', fragment: 'ocean' }, {
      attributes: ['position'], uniforms: ['world', 'viewProjection', 'camPos', 'time', 'sunDir', 'fogColor', 'fogDensity', 'rect', 'detail'], samplers: ['depthTex', 'noiseTex', 'wShallow', 'wNear', 'wOuter', 'wDeep', 'wSparkle'], needAlphaBlending: true,
    });
    m.setTexture('depthTex', dt); m.setTexture('noiseTex', nt);
    const wt: [string, string][] = [['wShallow', 'shallow'], ['wNear', 'near'], ['wOuter', 'outer'], ['wDeep', 'deep'], ['wSparkle', 'sparkle']];
    for (const [u, f] of wt) { const t = new Texture(`env/blue_bay/water/${f}.webp`, scene, false, false, Texture.TRILINEAR_SAMPLINGMODE); t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE; t.anisotropicFilteringLevel = 4; m.setTexture(u, t); }
    m.setVector4('rect', new Vector4(rect[0], rect[1], rect[2], rect[3]));
    m.setVector3('sunDir', sunDir.scale(-1).normalize());
    m.setColor3('fogColor', fogColor); m.setFloat('fogDensity', fogDensity); m.setFloat('detail', detail);
    m.backFaceCulling = false;
    mesh.material = m;
    scene.onBeforeRenderObservable.add(() => { const cam = scene.activeCamera; if (cam) m.setVector3('camPos', cam.globalPosition); });
  }
  update(dt: number) { this.t += dt; this.mat.setFloat('time', this.t); }
}
