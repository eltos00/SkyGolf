// 球場渲染架構（五層）：近景植被 / 主要遊玩區地形 / 中景海岸地標 / 遠景奇幻地標 / 天空
import {
  Scene, Mesh, VertexData, StandardMaterial, DynamicTexture, RawTexture, Texture, Color3, Vector3, MeshBuilder,
} from './bjs';
import { Hole, noise2 } from './course';
import { Sky } from './env/sky';
import { Ocean } from './env/ocean';
import { terrainMaterial } from './env/terrainMat';
import { loadEnvIndex, EnvSprites } from './env/sprites';
import { buildDecor } from './env/decor';
import { Vegetation } from './env/vegetation';
import { Props } from './env/props';

export interface Quality { key: string; terrainStep: number; texW: number; texH: number; plants: number; waterDetail: number; bloom: boolean }
export const QUALITY: Record<string, Quality> = {
  low: { key: 'low', terrainStep: 2.0, texW: 768, texH: 1536, plants: 0.35, waterDetail: 0, bloom: false },
  mid: { key: 'mid', terrainStep: 1.25, texW: 1024, texH: 2048, plants: 0.75, waterDetail: 1, bloom: false },
  high: { key: 'high', terrainStep: 1.0, texW: 2048, texH: 4096, plants: 1, waterDetail: 1, bloom: true },
};

// 日系動漫球場配色（降低飽和、保留明亮感）
const C = {
  fair1: [132, 206, 78], fair2: [110, 186, 62], rough: [88, 160, 56], deep: [66, 132, 48],
  green1: [156, 224, 104], green2: [120, 198, 80], fringe: [104, 182, 66], tee1: [130, 208, 80], tee2: [112, 192, 66],
  sand: [242, 228, 194], beach: [247, 238, 212], wet: [214, 204, 172], sea1: [104, 214, 204], sea2: [36, 126, 170],
  rock: [138, 126, 110], dirt: [178, 148, 106],
};
// 對齊天空盒太陽：方位角 140°（球員右後方）、仰角 45°
export const SUN_DIR = new Vector3(-0.455, -0.707, 0.542).normalize();
export const FOG_COLOR = new Color3(0.69, 0.85, 0.98); // 取樣自天空盒地平線平均色
export const FOG_DENSITY = 0.00085;

export class CourseView {
  scene: Scene; hole: Hole; q: Quality;
  terrain!: Mesh; flag!: Mesh; flagPole!: Mesh;
  sky: Sky; ocean!: Ocean; props: Props;
  minimap!: { url: string; w: number; h: number; ox: number; oy: number; scale: number };
  private paths: [number, number][][];
  private t = 0;
  decor: EnvSprites | null = null; decorReady = false;
  private hsGrid!: { data: Float32Array; w: number; h: number; x0: number; z0: number; gs: number };

  constructor(scene: Scene, hole: Hole, q: Quality) {
    this.scene = scene; this.hole = hole; this.q = q;
    this.paths = (hole.d as any).paths || [];
    scene.fogMode = Scene.FOGMODE_EXP2; scene.fogDensity = FOG_DENSITY; scene.fogColor = FOG_COLOR;
    const c = hole.cup;
    this.sky = new Sky(scene, SUN_DIR, new Vector3(c.x / 2, 0, c.z / 2), FOG_COLOR);
    this.buildTerrain();
    this.buildOcean();
    new Vegetation(scene, hole, q.plants);
    this.props = new Props(scene, hole, q.key);
    // 原畫環境物件（圖集 Billboard）：非同步載入切割索引後建立
    loadEnvIndex().then(idx => { this.decor = buildDecor(scene, hole, idx, FOG_COLOR, FOG_DENSITY, q.plants); this.decorReady = true; });
    this.buildFlag();
    this.buildMinimap();
  }

  private buildTerrain() {
    const h = this.hole, sc = this.scene, b = h.d.bounds;
    const st = this.q.terrainStep;
    const ix0 = b[0], iz0 = b[1], ix1 = b[2], iz1 = b[3];
    const nx = Math.ceil((ix1 - ix0) / st) + 1, nz = Math.ceil((iz1 - iz0) / st) + 1;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = ix0 + i * st, z = iz0 + j * st;
      pos.push(x, h.height(x, z), z);
      uv.push((x - ix0) / (ix1 - ix0), (z - iz0) / (iz1 - iz0));
    }
    // 效能實測（見 docs/PERFORMANCE_OPTIMIZATION.md）：曾嘗試將地形分區為 SubMesh 做視錐剔除，
    // 但瞄準視角幾乎整條球道都在畫面內，48 格分區只減少 11% 三角形卻多出 38 個 Draw Call，故維持單一網格。
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b2 = a + 1, c = a + nx, d = c + 1;
      idx.push(a, b2, c, b2, d, c);
    }
    const vd = new VertexData(); vd.positions = pos; vd.indices = idx; vd.uvs = uv;
    const nrm: number[] = []; VertexData.ComputeNormals(pos, idx, nrm); vd.normals = nrm;
    const mesh = new Mesh('terrain', sc); vd.applyToMesh(mesh); mesh.isPickable = false;

    this.terrain = mesh;
    const maps = this.paintTerrain(ix0, iz0, ix1, iz1);
    mesh.material = terrainMaterial(sc, maps.a, maps.b, maps.s, SUN_DIR, FOG_COLOR, FOG_DENSITY);
    // 外海海床
    const sea = MeshBuilder.CreateGround('seabed', { width: 9000, height: 9000 }, sc);
    sea.position = new Vector3((ix0 + ix1) / 2, -7, (iz0 + iz1) / 2);
    const sm = new StandardMaterial('seabedMat', sc); sm.diffuseColor = new Color3(0.08, 0.36, 0.55); sm.specularColor = Color3.Black(); sm.emissiveColor = new Color3(0.02, 0.1, 0.18);
    sea.material = sm; sea.isPickable = false;
  }

  private detailTexture() {
    const N = 512, t = new DynamicTexture('grassDetail', { width: N, height: N }, this.scene, true);
    const ctx = t.getContext() as CanvasRenderingContext2D;
    const img = ctx.createImageData(N, N), d = img.data;
    const hgt = new Float32Array(N * N);
    const wrap = (v: number) => ((v % N) + N) % N;
    // 隨機短草葉筆觸 → 高度場
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 9000; i++) {
      const x = rnd() * N, y = rnd() * N, L = 3 + rnd() * 7, a = -Math.PI / 2 + (rnd() - 0.5) * 0.9, v = 0.4 + rnd() * 0.6;
      for (let k = 0; k < L; k++) { const px = wrap(Math.round(x + Math.cos(a) * k)), py = wrap(Math.round(y + Math.sin(a) * k)); hgt[py * N + px] = Math.max(hgt[py * N + px], v * (1 - k / L * 0.4)); }
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, h0 = hgt[i];
      const dx = hgt[y * N + wrap(x + 1)] - hgt[y * N + wrap(x - 1)], dy = hgt[wrap(y + 1) * N + x] - hgt[wrap(y - 1) * N + x];
      const o = i * 4;
      d[o] = 112 + h0 * 46 + (noise2(x / 40, y / 40) - 0.5) * 30;
      d[o + 1] = 128 + dy * 70; d[o + 2] = 200; d[o + 3] = 128 + dx * 70;
    }
    ctx.putImageData(img, 0, 0); t.update(); t.hasAlpha = false;
    t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
    return t;
  }

  /** 繪製材質權重貼圖：ctrlA(短草,長草,深草,沙坑) ctrlB(泥土,岩石,沙灘,淺海床) + shade(修剪紋路/陰影/色調) */
  private paintTerrain(x0: number, z0: number, x1: number, z1: number) {
    const h = this.hole, W = this.q.texW, H = this.q.texH, sc = this.scene;
    const gs = 1.0;
    const gw = Math.ceil((x1 - x0) / gs) + 2, gh = Math.ceil((z1 - z0) / gs) + 2;
    const N = gw * gh;
    const hs = new Float32Array(N), ds = new Float32Array(N), fe = new Float32Array(N), fr = new Float32Array(N), eg = new Float32Array(N);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = x0 + i * gs, z = z0 + j * gs, k = j * gw + i;
      const p = h.project(x, z);
      hs[k] = h.height(x, z); ds[k] = p.d;
      fe[k] = h.fairwayEff(p.s); fr[k] = h.fairwayHalf(p.s); eg[k] = h.edge(p.s, p.d >= 0 ? 1 : -1);
    }
    const pd = new Float32Array(N).fill(99);
    for (const path of this.paths) for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = x0 + i * gs, z = z0 + j * gs; let best = 99;
      for (let q = 0; q < path.length - 1; q++) {
        const ax = path[q][0], az = path[q][1], dx = path[q + 1][0] - ax, dz = path[q + 1][1] - az, l2 = dx * dx + dz * dz;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
      }
      const k = j * gw + i; pd[k] = Math.min(pd[k], best);
    }
    const mk = () => ({ img: new ImageData(W, H) });
    const CA = mk(), CB = mk(), CS = mk();
    const ps = (x1 - x0) / W;
    const aa = (edge: number, v: number, w: number) => { const t = (edge - v) / w * 0.5 + 0.5; return t < 0 ? 0 : t > 1 ? 1 : t; };
    const shadows = h.trees.map(t => [t.x + 2.6 * t.scale, t.z - 1.6 * t.scale, t.canopyR * 0.95]);
    const G = h.d.green, gfr = 1 + G.fringe / Math.min(G.rx, G.rz);
    const w = new Float32Array(8); const sh = [1, 1, 1];
    const lay = (k: number, a: number) => { if (a <= 0) return; if (a > 1) a = 1; for (let j = 0; j < 8; j++) w[j] *= 1 - a; w[k] += a; };
    const mul = (r: number, g: number, b: number, a = 1) => { sh[0] *= 1 + (r - 1) * a; sh[1] *= 1 + (g - 1) * a; sh[2] *= 1 + (b - 1) * a; };
    for (let py = 0; py < H; py++) {
      const z = z0 + (py + 0.5) / H * (z1 - z0);
      const fz = (z - z0) / gs, j0 = Math.min(gh - 2, Math.floor(fz)), tz = fz - j0;
      for (let px = 0; px < W; px++) {
        const x = x0 + (px + 0.5) / W * (x1 - x0);
        const fx = (x - x0) / gs, i0 = Math.min(gw - 2, Math.floor(fx)), tx = fx - i0, k0 = j0 * gw + i0;
        const bl = (a: Float32Array) => (a[k0] * (1 - tx) + a[k0 + 1] * tx) * (1 - tz) + (a[k0 + gw] * (1 - tx) + a[k0 + gw + 1] * tx) * tz;
        const sameSign = (ds[k0] >= 0) === (ds[k0 + 1] >= 0) && (ds[k0] >= 0) === (ds[k0 + gw] >= 0);
        const d = sameSign || Math.abs(ds[k0]) < 3 ? bl(ds) : ds[k0];
        const ad = Math.abs(d), y = bl(hs), fhe = bl(fe), fhr = bl(fr), edge = bl(eg);
        const sx = (hs[k0 + 1] - hs[k0]) / gs, sz = (hs[k0 + gw] - hs[k0]) / gs, slope = Math.hypot(sx, sz);
        const n1 = noise2(x * 0.11, z * 0.11), n2 = noise2(x * 0.031 + 7, z * 0.031);
        w.fill(0); w[1] = 1; sh[0] = sh[1] = sh[2] = 1;
        // 長草→深草；大尺度色調變化（避免整片同色）
        lay(2, Math.min(1, Math.max(0, (ad - fhr - 9) / 9)));
        mul(0.94 + 0.12 * n2, 0.96 + 0.08 * n2, 0.92 + 0.1 * n1);
        // 球道：沿球道方向深淺交錯修剪紋路（抗鋸齒）
        const wF = aa(fhe, ad, ps * 1.5);
        if (wF > 0) {
          lay(0, wF);
          const u = (d + 300) / 6.5, v = Math.abs(u - Math.floor(u) - 0.5), ww = ps / 6.5 * 1.2;
          const st = Math.min(1, Math.max(0, (v - 0.25 + ww) / (2 * ww)));
          const f = 0.9 + 0.16 * st;
          mul(f * 1.02, f, f * 0.9, wF);
          mul(1, 1, 1, 0); if (ad > fhe - 1.2) mul(0.93, 0.95, 0.93, wF);
        }
        // 球道外第一刀
        const fc = aa(fhe + 1.8, ad, ps * 2) * (1 - wF);
        if (fc > 0) { lay(0, fc * 0.8); mul(0.86, 0.9, 0.84, fc); }
        // 發球台
        const tq = h.teeQ(x, z);
        if (tq < 1.3) {
          mul(0.85, 0.87, 0.85, Math.max(0, 1 - Math.abs(tq - 1.06) / 0.07));
          const tw = aa(1, tq, ps / h.d.teeBox.halfW * 1.5);
          if (tw > 0) { lay(0, tw); const uu = (x + 300) / 2.6, st = Math.abs(uu - Math.floor(uu) - 0.5) < 0.25 ? 1 : 0; mul(st ? 1.06 : 0.94, st ? 1.06 : 0.95, st ? 0.98 : 0.9, tw); }
        }
        // 果嶺：外圈陰影 → 邊緣 → 細緻果嶺（棋盤式修剪紋路）
        const gq = h.greenQ(x, z);
        if (gq < gfr + 0.3) {
          const eps = ps / Math.min(G.rx, G.rz) * 1.5;
          mul(0.82, 0.84, 0.82, Math.max(0, 1 - Math.abs(gq - gfr - 0.07) / 0.09));
          const wFr = aa(gfr, gq, eps); lay(0, wFr); mul(0.9, 0.93, 0.86, wFr);
          const wG = aa(1, gq, eps);
          if (wG > 0) {
            const a1 = (x * 0.8 + z * 0.6) / 2.4, a2 = (x * -0.6 + z * 0.8) / 2.4;
            const ch = ((Math.floor(a1) + Math.floor(a2)) & 1) ? 1.05 : 0.95;
            mul(1.08 * ch, 1.1 * ch, 1.0 * ch, wG);
          }
        }
        // 沙坑：白色細沙 + 邊緣陰影
        const bq = h.bunkerQ(x, z);
        if (bq < 1.3) {
          mul(0.78, 0.8, 0.8, Math.max(0, 1 - Math.abs(bq - 1.07) / 0.09));
          const wB = aa(1, bq, ps / 5 * 1.5); lay(3, wB);
          if (wB > 0) mul(1.08, 1.08, 1.06, wB * Math.max(0, 0.9 - bq));
        }
        // 泥土步道
        const pdist = bl(pd);
        if (pdist < 2.6) { lay(4, aa(1.5, pdist, ps * 2) * (1 - wF)); }
        // 沙灘
        lay(6, aa(ad, edge - 9, ps * 2) * (y > -0.2 ? 1 : 0));
        // 水池岸
        const pq = h.pondQ(x, z);
        if (pq < 1.6) { lay(6, aa(1.45, pq, 0.05)); }
        // 岩壁（陡坡）
        if (slope > 0.5 && y > -2) lay(5, Math.min(1, (slope - 0.5) / 0.3));
        // 水下淺海床
        if (y < 0.1) { lay(7, Math.min(1, (0.1 - y) / 0.4)); const dd = Math.min(1, -y / 6); mul(1 - dd * 0.5, 1 - dd * 0.3, 1 - dd * 0.15); }
        // 樹蔭
        if (y > 0.3) for (const s0 of shadows) {
          const dx = x - s0[0], dz = z - s0[1];
          if (dx > -s0[2] && dx < s0[2] && dz > -s0[2] && dz < s0[2]) { const q = (dx * dx + dz * dz) / (s0[2] * s0[2]); if (q < 1) mul(0.72 + 0.28 * q, 0.74 + 0.26 * q, 0.8 + 0.2 * q); }
        }
        const o = (py * W + px) * 4;
        CA.img.data[o] = w[0] * 255; CA.img.data[o + 1] = w[1] * 255; CA.img.data[o + 2] = w[2] * 255; CA.img.data[o + 3] = w[3] * 255;
        CB.img.data[o] = w[4] * 255; CB.img.data[o + 1] = w[5] * 255; CB.img.data[o + 2] = w[6] * 255; CB.img.data[o + 3] = w[7] * 255;
        CS.img.data[o] = Math.min(255, sh[0] * 127.5); CS.img.data[o + 1] = Math.min(255, sh[1] * 127.5); CS.img.data[o + 2] = Math.min(255, sh[2] * 127.5); CS.img.data[o + 3] = 255;
      }
    }
    // 以 RawTexture 上傳：canvas 會預乘 alpha，使 alpha=0 的權重通道 RGB 遺失
    const tex = (C: { img: ImageData }) => {
      const t = RawTexture.CreateRGBATexture(new Uint8Array(C.img.data.buffer), W, H, sc, true, false, Texture.TRILINEAR_SAMPLINGMODE);
      t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE; t.anisotropicFilteringLevel = 4; return t;
    };
    const a = tex(CA), b = tex(CB), s = tex(CS);
    return { a, b, s };
  }

  private buildOcean() {
    // 水深貼圖（0~12m）
    const h = this.hole, b = h.d.bounds, gs = 2;
    const w = Math.ceil((b[2] - b[0]) / gs), hh = Math.ceil((b[3] - b[1]) / gs);
    const data = new Uint8Array(w * hh);
    for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) {
      const y = h.height(b[0] + (i + 0.5) * gs, b[1] + (j + 0.5) * gs);
      data[j * w + i] = Math.max(0, Math.min(255, (-y / 12) * 255));
    }
    this.ocean = new Ocean(this.scene, data, w, hh, b, SUN_DIR, FOG_COLOR, FOG_DENSITY, this.q.waterDetail);
  }

  /** 依實際球洞資料繪製小地圖（非固定示意圖） */
  private buildMinimap() {
    const h = this.hole, W = 162, H = 400, S = 2;
    const z0 = -45, z1 = h.cup.z + 50, scale = (z1 - z0) / H;
    const cx = (h.d.tee[0] + h.cup.x) / 2;
    const ox = W / 2 - cx / scale, oy = H + z0 / scale;
    const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S;
    const c = cv.getContext('2d')!; const img = c.createImageData(W * S, H * S);
    for (let py = 0; py < H * S; py++) for (let px = 0; px < W * S; px++) {
      const x = (px / S - ox) * scale, z = (oy - py / S) * scale;
      const y = h.height(x, z), m = h.material(x, z);
      let col: number[];
      switch (m) {
        case 0: col = [150, 222, 96]; break;
        case 1: { const p = h.project(x, z); col = Math.floor((p.d + 300) / 6) % 2 ? [134, 212, 82] : [118, 196, 70]; break; }
        case 2: col = [84, 160, 56]; break; case 3: col = [64, 132, 46]; break;
        case 4: col = [246, 234, 200]; break; case 5: col = [164, 232, 110]; break; case 6: col = [110, 190, 70]; break;
        case 7: col = [244, 236, 210]; break; case 8: col = [140, 128, 112]; break;
        default: { const t = Math.min(1, Math.max(0, -y / 8)); col = [90 - 60 * t, 210 - 90 * t, 210 - 30 * t]; }
      }
      const o = (py * W * S + px) * 4; img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    for (const t of h.trees) {
      const px = (ox + (t.x + t.tx) / scale) * S, py = (oy - (t.z + t.tz) / scale) * S, r = 2.6 * t.scale * S;
      c.fillStyle = '#2d7a2c'; c.beginPath(); c.arc(px, py, r, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#5cbf4a'; c.beginPath(); c.arc(px - r * 0.25, py - r * 0.25, r * 0.55, 0, Math.PI * 2); c.fill();
    }
    const fx = (ox + h.cup.x / scale) * S, fy = (oy - h.cup.z / scale) * S;
    c.strokeStyle = '#fff'; c.lineWidth = S; c.beginPath(); c.moveTo(fx, fy); c.lineTo(fx, fy - 14 * S); c.stroke();
    c.fillStyle = '#e8213a'; c.beginPath(); c.moveTo(fx, fy - 14 * S); c.lineTo(fx + 9 * S, fy - 10.5 * S); c.lineTo(fx, fy - 7 * S); c.fill();
    this.minimap = { url: cv.toDataURL(), w: W, h: H, ox, oy, scale };
  }

  private buildFlag() {
    const sc = this.scene, cup = this.hole.cup;
    // ref 12：紅白相間旗桿 + 金色頂珠 + 紅旗白色高球桂冠徽章
    const pole = MeshBuilder.CreateCylinder('pole', { height: 2.4, diameter: 0.05, tessellation: 10 }, sc);
    pole.position = new Vector3(cup.x, cup.y + 1.2, cup.z);
    const pt = new DynamicTexture('poleTex', { width: 16, height: 128 }, sc, true);
    const pc = pt.getContext() as CanvasRenderingContext2D;
    for (let i = 0; i < 8; i++) { pc.fillStyle = i % 2 ? '#fbfbf8' : '#e0263a'; pc.fillRect(0, i * 16, 16, 16); }
    pt.update();
    const pm = new StandardMaterial('poleMat', sc); pm.diffuseTexture = pt; pm.emissiveColor = new Color3(0.35, 0.35, 0.35); pm.specularColor = new Color3(0.2, 0.2, 0.2); pole.material = pm;
    const knob = MeshBuilder.CreateSphere('poleKnob', { diameter: 0.09, segments: 8 }, sc);
    knob.position = new Vector3(cup.x, cup.y + 2.43, cup.z);
    const km = new StandardMaterial('knobMat', sc); km.diffuseColor = new Color3(1, 0.82, 0.3); km.emissiveColor = new Color3(0.5, 0.38, 0.1); knob.material = km;
    const ft = new DynamicTexture('flagTex', { width: 256, height: 176 }, sc, true);
    const c = ft.getContext() as CanvasRenderingContext2D;
    const fg = c.createLinearGradient(0, 0, 256, 176); fg.addColorStop(0, '#f2343f'); fg.addColorStop(1, '#c5142a');
    c.fillStyle = fg; c.fillRect(0, 0, 256, 176);
    // 白色高球徽章 + 雙側桂冠
    const cx = 128, cy = 86;
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(cx, cy, 26, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(200,40,50,.35)';
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.beginPath(); c.arc(cx + Math.cos(a) * 14, cy + Math.sin(a) * 14, 2.6, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#ffffff';
    for (const sg of [-1, 1]) for (let i = 0; i < 6; i++) {
      const a = Math.PI / 2 + sg * (0.5 + i * 0.36), lx = cx + Math.cos(a) * 44, ly = cy + Math.sin(a) * 40;
      c.save(); c.translate(lx, ly); c.rotate(a + sg * 0.9); c.beginPath(); c.ellipse(0, 0, 9, 4, 0, 0, Math.PI * 2); c.fill(); c.restore();
    }
    ft.update();
    const flag = MeshBuilder.CreatePlane('flag', { width: 0.8, height: 0.55, sideOrientation: Mesh.DOUBLESIDE, updatable: true }, sc);
    flag.setPivotPoint(new Vector3(-0.4, 0, 0));
    flag.position = new Vector3(cup.x + 0.4, cup.y + 2.08, cup.z);
    const fm = new StandardMaterial('flagMat', sc); fm.diffuseTexture = ft; fm.backFaceCulling = false; fm.emissiveColor = new Color3(0.3, 0.08, 0.08);
    flag.material = fm;
    this.flag = flag; this.flagPole = pole;
    // cup
    const cupM = MeshBuilder.CreateDisc('cup', { radius: 0.054 * 1.6, tessellation: 24 }, sc);
    cupM.rotation.x = Math.PI / 2; cupM.position = new Vector3(cup.x, cup.y + 0.012, cup.z);
    const cm = new StandardMaterial('cupMat', sc); cm.diffuseColor = new Color3(0.05, 0.05, 0.05); cm.specularColor = Color3.Black(); cupM.material = cm;
    const rim = MeshBuilder.CreateTorus('rim', { diameter: 0.054 * 3.2, thickness: 0.012, tessellation: 24 }, sc);
    rim.position = new Vector3(cup.x, cup.y + 0.01, cup.z);
    const rm = new StandardMaterial('rimMat', sc); rm.diffuseColor = Color3.White(); rm.emissiveColor = new Color3(0.4, 0.4, 0.4); rim.material = rm;
  }

  update(dt: number, windDir: number, windSpeed: number) {
    this.t += dt;
    this.sky.update(dt); this.ocean.update(dt); this.props.update(dt); this.decor?.update(dt);
    if (this.flag) this.flag.rotation.y = -windDir + Math.PI / 2 + Math.sin(this.t * 3) * 0.12 * (0.4 + windSpeed / 5);
  }
}
