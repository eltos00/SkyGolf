// 地形材質混合 Shader：8 種原畫地表材質（發球台/球道/果嶺短草、長草、深草、沙坑、泥土、岩石、沙灘、淺水海床）
// 以權重貼圖（ctrlA/ctrlB）混合，修剪紋路與樹蔭以 shade 貼圖疊乘；岩石使用三向投影避免懸崖拉伸
import { Scene, ShaderMaterial, Effect, Texture, Vector3, Color3 } from '../bjs';

Effect.ShadersStore['terrainVertexShader'] = `precision highp float;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
uniform mat4 world; uniform mat4 viewProjection;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
void main(){ vec4 w = world * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(world) * normal); vUV = uv; gl_Position = viewProjection * w; }`;
Effect.ShadersStore['terrainFragmentShader'] = `precision highp float;
varying vec3 vW; varying vec3 vN; varying vec2 vUV;
uniform sampler2D ctrlA; uniform sampler2D ctrlB; uniform sampler2D shadeT;
uniform sampler2D tGrass; uniform sampler2D tRough; uniform sampler2D tDeep; uniform sampler2D tSand; uniform sampler2D tSoil; uniform sampler2D tRock; uniform sampler2D tCliff;
uniform vec3 sunDir; uniform vec3 camPos; uniform vec3 fogColor; uniform float fogDensity;
vec3 two(sampler2D t, vec2 p, float sc){ return mix(texture2D(t, p / sc).rgb, texture2D(t, p / (sc * 2.73) + 0.37).rgb, 0.38); }
void main(){
  vec4 A = texture2D(ctrlA, vUV); vec4 B = texture2D(ctrlB, vUV); vec3 S = texture2D(shadeT, vUV).rgb * 2.0;
  vec2 p = vW.xz; vec3 n = normalize(vN);
  vec3 bw = pow(abs(n), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
  // 懸崖立面：第02批 cliff_side（海平面為濕岩、越高越亮）；水平面仍用岩石磚
  float cv = clamp(0.02 + (vW.y + 1.5) / 14.0, 0.02, 0.84);
  vec3 rock = texture2D(tCliff, vec2(vW.z / 68.0, cv)).rgb * bw.x + texture2D(tRock, vW.xz / 7.0).rgb * bw.y + texture2D(tCliff, vec2(vW.x / 68.0, cv)).rgb * bw.z;
  vec3 sand = two(tSand, p, 6.0);
  vec3 c = two(tGrass, p, 5.0) * A.r + two(tRough, p, 3.2) * A.g + two(tDeep, p, 3.0) * A.b + sand * A.a
         + two(tSoil, p, 4.0) * B.r + rock * B.g + sand * vec3(1.06, 1.05, 1.02) * B.b + sand * vec3(0.62, 0.92, 0.9) * B.a;
  c /= max(A.r + A.g + A.b + A.a + B.r + B.g + B.b + B.a, 0.001);
  c *= S;
  float ndl = max(dot(n, -normalize(sunDir)), 0.0);
  vec3 lit = c * (0.66 + 0.5 * ndl) * vec3(1.0, 0.99, 0.97);
  float d = length(camPos - vW);
  float f = 1.0 - exp(-pow(d * fogDensity, 2.0));
  gl_FragColor = vec4(mix(lit, fogColor, f), 1.0);
}`;

export function terrainMaterial(scene: Scene, ctrlA: Texture, ctrlB: Texture, shade: Texture, sunDir: Vector3, fogColor: Color3, fogDensity: number) {
  const m = new ShaderMaterial('terrainMat', scene, { vertex: 'terrain', fragment: 'terrain' }, {
    attributes: ['position', 'normal', 'uv'], uniforms: ['world', 'viewProjection', 'sunDir', 'camPos', 'fogColor', 'fogDensity'],
    samplers: ['ctrlA', 'ctrlB', 'shadeT', 'tGrass', 'tRough', 'tDeep', 'tSand', 'tSoil', 'tRock', 'tCliff'],
  });
  const tile = (n: string) => { const t = new Texture(`env/blue_bay/terrain/${n}.webp`, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE); t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE; t.anisotropicFilteringLevel = 8; return t; };
  m.setTexture('ctrlA', ctrlA); m.setTexture('ctrlB', ctrlB); m.setTexture('shadeT', shade);
  m.setTexture('tGrass', tile('green')); m.setTexture('tRough', tile('rough')); m.setTexture('tDeep', tile('deep'));
  m.setTexture('tSand', tile('sand')); m.setTexture('tSoil', tile('soil')); m.setTexture('tRock', tile('rock'));
  { const c = new Texture('env/blue_bay/terrain/cliff_side.webp', scene, false, true, Texture.TRILINEAR_SAMPLINGMODE); c.wrapU = Texture.WRAP_ADDRESSMODE; c.wrapV = Texture.CLAMP_ADDRESSMODE; c.anisotropicFilteringLevel = 4; m.setTexture('tCliff', c); }
  m.setVector3('sunDir', sunDir); m.setColor3('fogColor', fogColor); m.setFloat('fogDensity', fogDensity);
  scene.onBeforeRenderObservable.add(() => { const c = scene.activeCamera; if (c) m.setVector3('camPos', c.globalPosition); });
  return m;
}
