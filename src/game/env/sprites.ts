// 環境美術 Billboard 系統：從 env_index.json 讀取圖集切割座標，每種物件一個網格 + GPU Thin Instances
// 垂直軸向 Billboard（底部錨點貼地），保留原畫 100% 色彩（不受光照影響），只套用空氣透視霧化與植物微風擺動
import { assets } from '../../assets';
import { Scene, Mesh, VertexData, ShaderMaterial, Effect, Texture, Vector3, Color3, Matrix } from '../bjs';

Effect.ShadersStore['envSpriteVertexShader'] = `precision highp float;
attribute vec3 position; attribute vec2 uv;
#ifdef INSTANCES
attribute vec4 world0; attribute vec4 world1; attribute vec4 world2; attribute vec4 world3;
#endif
uniform mat4 world; uniform mat4 viewProjection; uniform vec3 camRight; uniform vec3 upDir; uniform float time; uniform float sway;
varying vec2 vUV; varying vec3 vW; varying float vLy;
void main(){
#ifdef INSTANCES
  mat4 fw = mat4(world0, world1, world2, world3);
#else
  mat4 fw = world;
#endif
  vec3 c = fw[3].xyz; float sx = fw[0][0]; float sy = fw[1][1];
  float ph = c.x * 0.13 + c.z * 0.07;
  float bend = sway * position.y * position.y * (sin(time * 1.3 + ph) * 0.7 + sin(time * 2.9 + ph * 1.7) * 0.3);
  vec3 w = c + camRight * (position.x * sx + bend * sy) + upDir * (position.y * sy);
  vUV = uv; vW = w; vLy = position.y;
  gl_Position = viewProjection * vec4(w, 1.0);
}`;
Effect.ShadersStore['envSpriteFragmentShader'] = `precision highp float;
varying vec2 vUV; varying vec3 vW; varying float vLy;
uniform sampler2D atlas; uniform vec3 camPos; uniform vec3 fogColor; uniform float fogDensity; uniform float ground; uniform float alphaCut;
void main(){
  vec4 t = texture2D(atlas, vUV);
  if (t.a < alphaCut) discard;
  vec3 c = t.rgb;
  // 貼地陰影：底部略暗，讓物件「坐」在地面上
  c *= mix(1.0 - ground, 1.0, smoothstep(0.0, 0.12, vLy));
  float d = length(camPos - vW);
  float f = 1.0 - exp(-pow(d * fogDensity, 2.0));
  gl_FragColor = vec4(mix(c, fogColor, f), 1.0);
}`;

export interface AtlasItem { x: number; y: number; w: number; h: number }
export interface AtlasDef { atlas: string; size: number; scale: number; items: Record<string, AtlasItem> }
export type EnvIndex = Record<string, AtlasDef>;

let indexCache: Promise<EnvIndex> | null = null;
export function loadEnvIndex(base = 'env/blue_bay/env_index.json') {
  return indexCache ??= fetch(base).then(r => r.json());
}

export interface SpriteOpts { flip?: boolean; sink?: number }

/** 一個圖集 = 一個材質；每個用到的物件 = 一個帶 Thin Instances 的四邊形網格 */
class AtlasLayer {
  mat: ShaderMaterial; tex: Texture;
  lists = new Map<string, number[]>();
  meshes = new Map<string, Mesh>();
  constructor(private scene: Scene, public def: AtlasDef, key: string, fogColor: Color3, fogDensity: number, sway: number) {
    // 經資源管理器共用：同一圖集在同一場景只建立一個貼圖；手機平衡／省電模式改用 1024 分級版本（UV 為比例座標，切割位置不變）
    this.tex = assets.texture(scene, def.atlas, (u) => { const t = new Texture(u, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE); t.hasAlpha = true; t.anisotropicFilteringLevel = 4; return t; }, 'envSprite');
    const m = this.mat = new ShaderMaterial('envSprite_' + key, scene, { vertex: 'envSprite', fragment: 'envSprite' }, {
      attributes: ['position', 'uv'], uniforms: ['world', 'viewProjection', 'camRight', 'upDir', 'camPos', 'fogColor', 'fogDensity', 'time', 'sway', 'ground', 'alphaCut'], samplers: ['atlas'],
    });
    m.setTexture('atlas', this.tex); m.setColor3('fogColor', fogColor); m.setFloat('fogDensity', fogDensity);
    m.setFloat('sway', sway); m.setFloat('ground', 0.22); m.setFloat('alphaCut', 0.42); m.backFaceCulling = false;
  }
  /** 依圖集座標建立底部錨點四邊形（寬 1、高 1，由實例矩陣縮放） */
  quad(name: string) {
    const it = this.def.items[name], S = this.def.size / (this.def.scale || 1);
    const e = 0.5 / S; // 內縮半像素避免取到鄰格
    const u0 = it.x / S + e, u1 = (it.x + it.w) / S - e;
    const vT = 1 - it.y / S - e, vB = 1 - (it.y + it.h) / S + e;
    const vd = new VertexData();
    vd.positions = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0];
    vd.uvs = [u0, vB, u1, vB, u1, vT, u0, vT];
    vd.indices = [0, 1, 2, 0, 2, 3];
    vd.normals = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
    const mesh = new Mesh('spr_' + name, this.scene); vd.applyToMesh(mesh);
    mesh.material = this.mat; mesh.isPickable = false; mesh.alwaysSelectAsActiveMesh = true;
    return mesh;
  }
  aspect(name: string) { const it = this.def.items[name]; return it.w / it.h; }
}

export class EnvSprites {
  layers = new Map<string, AtlasLayer>();
  dynamic: { mesh: Mesh; base: Vector3; update?: (m: Mesh, t: number, base: Vector3) => void }[] = [];
  t = 0;
  constructor(private scene: Scene, public index: EnvIndex, private fogColor: Color3, private fogDensity: number) {
    scene.onBeforeRenderObservable.add(() => {
      const cam = scene.activeCamera; if (!cam) return;
      const v = cam.getViewMatrix(); // 第一欄 = 相機右方向（世界座標）
      const r = new Vector3(v.m[0], 0, v.m[8]); if (r.lengthSquared() < 1e-6) r.set(1, 0, 0); r.normalize();
      // 俯視鏡頭時逐漸改為朝相機傾斜（避免從正上方看成細線）；一般視角維持垂直
      const camUp = new Vector3(v.m[1], v.m[5], v.m[9]).normalize(), fy = v.m[6];
      const tilt = Math.min(1, Math.max(0, (Math.abs(fy) - 0.45) / 0.45));
      const up = Vector3.Lerp(new Vector3(0, 1, 0), camUp, tilt).normalize();
      for (const L of this.layers.values()) { L.mat.setVector3('camRight', r); L.mat.setVector3('upDir', up); L.mat.setVector3('camPos', cam.globalPosition); L.mat.setFloat('time', this.t); }
    });
  }
  /** 取得/建立圖集層；fogMul 用於遠景浮空島（較少霧化以保持輪廓） */
  layer(cat: string, fogMul = 1, sway = 0, tag = '') {
    const key = cat + tag;
    let L = this.layers.get(key);
    if (!L) { L = new AtlasLayer(this.scene, this.index[cat], key, this.fogColor, this.fogDensity * fogMul, sway); this.layers.set(key, L); }
    return L;
  }
  has(cat: string, name: string) { return !!this.index[cat]?.items[name]; }
  aspect(cat: string, name: string) { return this.index[cat].items[name].w / this.index[cat].items[name].h; }
  /** 靜態擺放：height = 公尺高度，寬度依原畫比例 */
  add(cat: string, name: string, x: number, y: number, z: number, height: number, o: SpriteOpts = {}, L = this.layer(cat)) {
    if (!this.has(cat, name)) return;
    const w = height * L.aspect(name) * (o.flip ? -1 : 1);
    let list = L.lists.get(name); if (!list) { list = []; L.lists.set(name, list); }
    list.push(w, 0, 0, 0, 0, height, 0, 0, 0, 0, 1, 0, x, y - (o.sink ?? 0.08) * height, z, 1);
  }
  /** 動態物件（帆船、飛空艇、海豚…）：獨立網格，每幀由 update 移動 */
  addDynamic(cat: string, name: string, base: Vector3, height: number, update?: (m: Mesh, t: number, base: Vector3) => void, fogMul = 1, flip = false) {
    if (!this.has(cat, name)) return null;
    const L = this.layer(cat, fogMul, 0, '_d' + fogMul); // 動態物件獨立材質（非 Instancing 版本 Shader）
    const m = L.quad(name);
    m.scaling.set(height * L.aspect(name) * (flip ? -1 : 1), height, 1); m.position.copyFrom(base);
    this.dynamic.push({ mesh: m, base: base.clone(), update });
    return m;
  }
  build() {
    for (const L of this.layers.values()) for (const [name, list] of L.lists) {
      if (!list.length) continue;
      const m = L.quad(name);
      m.thinInstanceSetBuffer('matrix', new Float32Array(list), 16);
      L.meshes.set(name, m);
    }
  }
  /** 使用統計：回傳實際用到的物件名稱 */
  used() {
    const s = new Set<string>();
    for (const [k, L] of this.layers) { for (const n of L.lists.keys()) s.add(k.replace(/_d.*$/, '') + '/' + n); }
    for (const d of this.dynamic) s.add(d.mesh.name.replace('spr_', '@'));
    return s;
  }
  update(dt: number) {
    this.t += dt;
    for (const d of this.dynamic) d.update?.(d.mesh, this.t, d.base);
  }
}
export { Matrix };
