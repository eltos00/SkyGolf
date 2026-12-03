// 第三、四層地形：燈塔小島、度假村島、遠山群島（空氣透視）與海岸木圍欄；島上建築與奇幻遠景改用原畫 Billboard（decor.ts）
import { Scene, Mesh, MeshBuilder, StandardMaterial, DynamicTexture, Texture, Color3, Color4, Vector3, Matrix, Quaternion, VertexData, TransformNode } from '../bjs';
import { Hole, mulberry32, noise2 } from '../course';

const mat = (scene: Scene, name: string, col: string, emi = 0.12, spec = 0.05) => {
  const m = new StandardMaterial(name, scene); const c = Color3.FromHexString(col);
  m.diffuseColor = c; m.emissiveColor = c.scale(emi); m.specularColor = new Color3(spec, spec, spec); return m;
};
function dtex(scene: Scene, name: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, alpha = false) {
  const t = new DynamicTexture(name, { width: w, height: h }, scene, true);
  const c = t.getContext() as CanvasRenderingContext2D; draw(c); t.update(); t.hasAlpha = alpha; return t;
}

/** 自然小島：平台 + 岩壁 + 沙灘，頂點色彩 */
function islet(scene: Scene, name: string, x: number, z: number, R: number, H: number, seed: number, cliff = 0.5) {
  const rings = 14, segs = 48, pos: number[] = [], col: number[] = [], ind: number[] = [];
  const grass = [0.36, 0.7, 0.26], rock = [0.55, 0.5, 0.44], sand = [0.94, 0.9, 0.76];
  for (let r = 0; r <= rings; r++) for (let s = 0; s < segs; s++) {
    const a = s / segs * Math.PI * 2, t = r / rings;
    const wob = 1 + 0.22 * (noise2(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + seed) - 0.5);
    const rr = t * R * wob * 1.25;
    let y: number;
    if (t < 0.78) y = H * (1 - Math.pow(t / 0.78, 6)) + 1.2 * noise2(Math.cos(a) * rr / 8 + seed, Math.sin(a) * rr / 8);
    else y = H * (1 - Math.pow(0.78 / 0.78, 6)) - (t - 0.78) / 0.22 * (H * cliff + 3);
    y = Math.max(y, -6);
    pos.push(x + Math.cos(a) * rr, y, z + Math.sin(a) * rr);
    const c = y > H * 0.55 ? grass : y > 0.9 ? rock : sand;
    const n = 0.9 + 0.2 * noise2(a * 3, t * 5);
    col.push(c[0] * n, c[1] * n, c[2] * n, 1);
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
    const a = r * segs + s, b = r * segs + (s + 1) % segs, c = a + segs, d = b + segs;
    ind.push(a, c, b, b, c, d);
  }
  const vd = new VertexData(); vd.positions = pos; vd.indices = ind; vd.colors = col;
  const nrm: number[] = []; VertexData.ComputeNormals(pos, ind, nrm); vd.normals = nrm;
  const m = new Mesh(name, scene); vd.applyToMesh(m);
  const mt = new StandardMaterial(name + 'M', scene); mt.diffuseColor = Color3.White(); mt.specularColor = new Color3(0.03, 0.03, 0.03); mt.emissiveColor = new Color3(0.08, 0.1, 0.08);
  m.material = mt; m.isPickable = false; m.convertToFlatShadedMesh();
  return m;
}

export class Props {
  private t = 0;
  constructor(scene: Scene, hole: Hole, quality: string) {
    const cup = hole.cup;
    const white = mat(scene, 'pWhite', '#f6f4ee', 0.18), coral = mat(scene, 'pCoral', '#e8664f', 0.12), blue = mat(scene, 'pBlue', '#2f6fd6', 0.12), wood = mat(scene, 'pWood', '#8a5f3a', 0.1), dark = mat(scene, 'pDark', '#2a3242', 0.1);
    // 燈塔島、度假村島、遠山群島：已改用第02批原畫「遠景島嶼圖集」Billboard（decor.ts）
    void cup; void white; void coral; void blue; void dark;
    void islet;
    // ---- 圍欄 ----
    this.fence(scene, hole, wood);
    void quality; void Color4; void Matrix; void Quaternion;
  }

  /** 海岸繩索木樁圍欄：第02批原畫 rope_fence.png，每段 = 兩根木樁 + 兩條麻繩，沿圍欄路徑以垂直面首尾相接 */
  private fence(scene: Scene, hole: Hole, _wood: StandardMaterial) {
    const SEG = 3.2;                         // 木樁間距（公尺）
    const PX = 1762, POST0 = 205, IMG_W = 2172, IMG_H = 724;
    const ext = SEG * POST0 / PX, Hh = SEG * IMG_H / PX;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [], nrm: number[] = [];
    for (const path of hole.fencePaths()) {
      // 依固定間距重新取樣路徑
      const pts: [number, number][] = [path[0]]; let carry = 0;
      for (let i = 0; i < path.length - 1; i++) {
        const [x0, z0] = path[i], [x1, z1] = path[i + 1], L = Math.hypot(x1 - x0, z1 - z0);
        let d = SEG - carry;
        while (d <= L) { pts.push([x0 + (x1 - x0) * d / L, z0 + (z1 - z0) * d / L]); d += SEG; }
        carry = L - (d - SEG);
      }
      for (let i = 0; i < pts.length - 1; i++) {
        const [xa, za] = pts[i], [xb, zb] = pts[i + 1], L = Math.hypot(xb - xa, zb - za); if (L < 0.5) continue;
        const dx = (xb - xa) / L, dz = (zb - za) / L;
        const ya = hole.height(xa, za) - 0.06, yb = hole.height(xb, zb) - 0.06;
        const ax = xa - dx * ext, az = za - dz * ext, bx = xb + dx * ext, bz = zb + dz * ext;
        const k = pos.length / 3; const h = Hh * L / SEG;
        pos.push(ax, ya, az, bx, yb, bz, bx, yb + h, bz, ax, ya + h, az);
        uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        for (let q = 0; q < 4; q++) nrm.push(-dz, 0, dx);
        idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
    }
    if (!pos.length) return;
    const mesh = new Mesh('ropeFence', scene); const vd = new VertexData();
    vd.positions = pos; vd.uvs = uv; vd.indices = idx; vd.normals = nrm; vd.applyToMesh(mesh);
    const t = new Texture('env/blue_bay/buildings/rope_fence.webp', scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
    t.hasAlpha = true; t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
    const m = new StandardMaterial('ropeFenceMat', scene);
    m.diffuseTexture = t; m.useAlphaFromDiffuseTexture = true; m.transparencyMode = 1; m.alphaCutOff = 0.45;
    m.backFaceCulling = false; m.disableLighting = true; m.emissiveColor = new Color3(1, 1, 1);
    mesh.material = m; mesh.isPickable = false;
    void IMG_W;
  }
  update(dt: number) { this.t += dt; }
}
