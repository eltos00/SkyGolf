// ⚠ 自動產生：請修改 src/game/course.ts，再執行 npm run sync:shared
// 資料驅動的球洞地形：高度、法線、材質皆由球洞 JSON 解析計算，物理與繪製共用同一來源。

export enum Mat { TEE, FAIRWAY, ROUGH, DEEP, BUNKER, GREEN, FRINGE, BEACH, ROCK, ICE, WATER, OB }

export const MAT_NAME: Record<Mat, string> = {
  [Mat.TEE]: '發球台', [Mat.FAIRWAY]: '球道', [Mat.ROUGH]: '長草區', [Mat.DEEP]: '深草區',
  [Mat.BUNKER]: '沙坑', [Mat.GREEN]: '果嶺', [Mat.FRINGE]: '果嶺邊緣', [Mat.BEACH]: '沙灘',
  [Mat.ROCK]: '岩石', [Mat.ICE]: '冰面', [Mat.WATER]: '水域', [Mat.OB]: '界外',
};

export interface MatProps { e: number; grip: number; roll: number; lie: number; spinKeep: number; accLie: number }
// e=彈跳係數 grip=落地摩擦 roll=滾動阻力 lie=力量修正 spinKeep=球位旋轉保留 accLie=精準區修正
export const MAT_PROPS: Record<Mat, MatProps> = {
  [Mat.TEE]: { e: 0.36, grip: 0.42, roll: 0.42, lie: 1.0, spinKeep: 1.0, accLie: 1.0 },
  [Mat.FAIRWAY]: { e: 0.36, grip: 0.42, roll: 0.42, lie: 1.0, spinKeep: 1.0, accLie: 1.0 },
  [Mat.ROUGH]: { e: 0.24, grip: 0.5, roll: 0.9, lie: 0.86, spinKeep: 0.55, accLie: 0.85 },
  [Mat.DEEP]: { e: 0.14, grip: 0.6, roll: 1.4, lie: 0.72, spinKeep: 0.35, accLie: 0.7 },
  [Mat.BUNKER]: { e: 0.06, grip: 0.8, roll: 1.4, lie: 0.62, spinKeep: 0.5, accLie: 0.75 },
  [Mat.GREEN]: { e: 0.32, grip: 0.45, roll: 0.062, lie: 1.0, spinKeep: 1.0, accLie: 1.0 },
  [Mat.FRINGE]: { e: 0.32, grip: 0.45, roll: 0.16, lie: 0.97, spinKeep: 0.9, accLie: 1.0 },
  [Mat.BEACH]: { e: 0.08, grip: 0.8, roll: 1.2, lie: 0.65, spinKeep: 0.5, accLie: 0.75 },
  [Mat.ROCK]: { e: 0.62, grip: 0.15, roll: 0.09, lie: 0.9, spinKeep: 0.8, accLie: 0.9 },
  [Mat.ICE]: { e: 0.45, grip: 0.05, roll: 0.02, lie: 0.9, spinKeep: 0.8, accLie: 0.85 },
  [Mat.WATER]: { e: 0, grip: 1, roll: 5, lie: 0, spinKeep: 0, accLie: 0 },
  [Mat.OB]: { e: 0, grip: 1, roll: 5, lie: 0, spinKeep: 0, accLie: 0 },
};

export interface Tree { x: number; z: number; y: number; h: number; trunkR: number; canopyR: number; lean: number; rot: number; scale: number; tx: number; tz: number; kind: number }
export interface Rock { x: number; z: number; y: number; r: number; rot: number; sy: number }
/** 椰子樹原型：樹頂水平偏移（公尺）與高度 */
export const PALM_KINDS = [{ top: 0.6, h: 9.5 }, { top: 1.5, h: 9 }, { top: 3.4, h: 7.6 }];

export interface HoleData {
  number: number; par: number; teeHeight: number; greenHeight: number;
  tee: [number, number]; pin: [number, number]; centerline: [number, number][];
  fairwayHalf: number; fairwayEndS: number;
  green: { center: [number, number]; rx: number; rz: number; rot: number; slope: [number, number]; fringe: number };
  teeBox: { center: [number, number]; halfW: number; halfL: number };
  bunkers: { c: [number, number]; rx: number; rz: number; rot: number }[];
  island: { left: number; right: number; bays: { side: number; s: number; width: number; depth: number }[] };
  cliffs?: { side: number; s0: number; s1: number }[];
  ponds?: { c: [number, number]; rx: number; rz: number; rot: number }[];
  trees: { seed: number; spacing: number };
  bounds: [number, number, number, number];
  wind: { min: number; max: number };
  minimap: { img: string; w: number; h: number; ox: number; oy: number; scale: number };
}
export interface CourseData { id: string; name: string; difficulty: number; theme: string; holes: HoleData[] }

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// 確定性雜訊（value noise）
function hash(x: number, y: number) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177 | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise2(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export class Hole {
  d: HoleData;
  segLen: number[] = []; cum: number[] = []; L = 0;
  trees: Tree[] = [];
  rocks: Rock[] = [];
  cup: { x: number; z: number; y: number };
  waterLevel = 0;
  private gcos: number; private gsin: number;

  constructor(d: HoleData) {
    this.d = d;
    const c = d.centerline;
    this.cum.push(0);
    for (let i = 0; i < c.length - 1; i++) {
      const l = Math.hypot(c[i + 1][0] - c[i][0], c[i + 1][1] - c[i][1]);
      this.segLen.push(l); this.L += l; this.cum.push(this.L);
    }
    this.gcos = Math.cos(d.green.rot); this.gsin = Math.sin(d.green.rot);
    this.cup = { x: d.pin[0], z: d.pin[1], y: 0 };
    this.cup.y = this.height(d.pin[0], d.pin[1]);
    this.placeTrees();
    this.placeRocks();
  }

  /** 最近中心線位置：s=沿線距離，d=側向距離（右為正） */
  project(x: number, z: number) {
    const c = this.d.centerline;
    let best = 1e9, bs = 0, bd = 0;
    for (let i = 0; i < c.length - 1; i++) {
      const ax = c[i][0], az = c[i][1], dx = c[i + 1][0] - ax, dz = c[i + 1][1] - az;
      const l2 = dx * dx + dz * dz;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + dx * t, pz = az + dz * t;
      const dist = Math.hypot(x - px, z - pz);
      if (dist < best) {
        best = dist;
        const l = Math.sqrt(l2);
        const side = ((x - px) * (dz / l) + (z - pz) * (-dx / l)) >= 0 ? 1 : -1;
        bs = this.cum[i] + t * this.segLen[i]; bd = dist * side;
      }
    }
    return { s: bs - 12, d: bd };
  }

  fairwayHalf(s: number) { return this.d.fairwayHalf + 3 * Math.sin(s / 47 + 0.6); }
  /** 實際修剪球道寬度（起點與終點平滑收窄） */
  fairwayEff(s: number) {
    const e = this.d.fairwayEndS;
    return this.fairwayHalf(s) * smooth(4, 22, s) * (1 - smooth(e - 34, e + 2, s));
  }
  edge(s: number, side: number) {
    const isl = this.d.island;
    let e = side > 0 ? isl.right : isl.left;
    e += 5 * Math.sin(s / 31 + (side > 0 ? 1.7 : 0.2)) + 3 * Math.sin(s / 13);
    for (const b of isl.bays) if (b.side === side) {
      const k = Math.exp(-Math.pow((s - b.s) / (b.width * 0.5), 2));
      e -= b.depth * k;
    }
    return e;
  }

  /** 海岸懸崖程度 0~1 */
  cliff(s: number, side: number) {
    let c = 0;
    for (const k of this.d.cliffs || []) if (k.side === side) c = Math.max(c, smooth(k.s0 - 18, k.s0, s) * (1 - smooth(k.s1, k.s1 + 18, s)));
    return c;
  }
  greenQ(x: number, z: number) {
    const g = this.d.green; const dx = x - g.center[0], dz = z - g.center[1];
    const lx = dx * this.gcos - dz * this.gsin, lz = dx * this.gsin + dz * this.gcos;
    return Math.sqrt((lx / g.rx) ** 2 + (lz / g.rz) ** 2);
  }
  bunkerQ(x: number, z: number) {
    let q = 99;
    for (const b of this.d.bunkers) {
      const c = Math.cos(b.rot), s = Math.sin(b.rot);
      const dx = x - b.c[0], dz = z - b.c[1];
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      const wob = 1 + 0.12 * Math.sin(Math.atan2(lz, lx) * 3 + b.c[0]);
      q = Math.min(q, Math.sqrt((lx / b.rx) ** 2 + (lz / b.rz) ** 2) / wob);
    }
    return q;
  }
  pondQ(x: number, z: number) {
    let q = 99;
    for (const b of this.d.ponds || []) {
      const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = x - b.c[0], dz = z - b.c[1];
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      const wob = 1 + 0.1 * Math.sin(Math.atan2(lz, lx) * 4 + b.c[1]);
      q = Math.min(q, Math.sqrt((lx / b.rx) ** 2 + (lz / b.rz) ** 2) / wob);
    }
    return q;
  }
  teeQ(x: number, z: number) {
    const t = this.d.teeBox;
    return Math.max(Math.abs(x - t.center[0]) / t.halfW, Math.abs(z - t.center[1]) / t.halfL);
  }

  private along(s: number) {
    const d = this.d;
    const Lg = this.L - 12 - 16;
    const fb = (d as any).fairwayHeight ?? d.teeHeight;
    let h = fb + (d.teeHeight - fb) * (1 - smooth(6, 48, s)) + (d.greenHeight - fb) * smooth(Lg * 0.55, Lg * 0.97, s);
    const mid = smooth(25, 60, s) * (1 - smooth(Lg - 70, Lg - 30, s));
    h += 1.1 * Math.sin(s / 33 + 1) * mid;
    return h;
  }

  height(x: number, z: number): number {
    const { s, d } = this.project(x, z);
    const ad = Math.abs(d);
    const side = d >= 0 ? 1 : -1;
    const fh = this.fairwayHalf(s);
    const edge = this.edge(s, side);
    let h = this.along(s);
    h += 0.22 * (noise2(x / 9, z / 9) - 0.5);
    const out = smooth(fh - 2, fh + 18, ad);
    h += out * (0.9 + 1.6 * noise2(x / 23 + 7, z / 23));
    // tee box
    const tq = this.teeQ(x, z);
    if (tq < 1.35) h = h + (this.d.teeHeight + 0.35 - h) * smooth(1.35, 1.0, tq);
    // green
    const gq = this.greenQ(x, z);
    if (gq < 1.6) {
      const g = this.d.green;
      const gh = this.d.greenHeight + g.slope[0] * (x - g.center[0]) + g.slope[1] * (z - g.center[1])
        + 0.1 * Math.sin((x - g.center[0]) / 5) * Math.cos((z - g.center[1]) / 6);
      h = h + (gh - h) * smooth(1.6, 1.05, gq);
    }
    // bunkers
    const bq = this.bunkerQ(x, z);
    if (bq < 1.25) h -= 0.55 * smooth(1.25, 0.65, bq) - 0.08 * smooth(1.25, 1.05, bq) * smooth(0.9, 1.05, bq);
    // 水池
    const pq = this.pondQ(x, z);
    if (pq < 1.5) h = h + (-1.8 - h) * smooth(1.5, 0.85, pq);
    // shoreline（懸崖段：陡降入海）
    const cf = this.cliff(s, side);
    const bw = 16 - 12 * cf;
    const shore = smooth(edge - bw, edge, ad);
    const base = 0.6 - 4.2 * cf;
    h = h + (base - h) * shore;
    if (cf > 0 && ad > edge - bw && ad < edge) h += cf * 0.9 * (noise2(x / 3, z / 3) - 0.5);
    if (ad > edge) h = base - (ad - edge) * (0.45 + 0.8 * cf) - 0.6 * noise2(x / 15, z / 15);
    return Math.max(h, -7);
  }

  normal(x: number, z: number): [number, number, number] {
    const e = 0.2;
    const hx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e);
    const hz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
    const l = Math.hypot(hx, 1, hz);
    return [-hx / l, 1 / l, -hz / l];
  }

  material(x: number, z: number): Mat {
    const b = this.d.bounds;
    if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) return Mat.OB;
    const h = this.height(x, z);
    if (h < this.waterLevel) return Mat.WATER;
    if (this.teeQ(x, z) <= 1) return Mat.TEE;
    const gq = this.greenQ(x, z);
    if (gq <= 1) return Mat.GREEN;
    if (gq <= 1 + this.d.green.fringe / Math.min(this.d.green.rx, this.d.green.rz)) return Mat.FRINGE;
    if (this.bunkerQ(x, z) <= 1) return Mat.BUNKER;
    const { s, d } = this.project(x, z);
    const ad = Math.abs(d);
    const edge = this.edge(s, d >= 0 ? 1 : -1);
    const cf = this.cliff(s, d >= 0 ? 1 : -1);
    if (cf > 0.45 && ad > edge - 16 + 12 * cf - 1) return Mat.ROCK;
    if (ad > edge - 9) return Mat.BEACH;
    const fh = this.fairwayHalf(s);
    if (ad <= this.fairwayEff(s)) return Mat.FAIRWAY;
    if (ad <= fh + 14) return Mat.ROUGH;
    return Mat.DEEP;
  }

  private okTreeSpot(x: number, z: number) {
    if (this.greenQ(x, z) < 1.9 || this.bunkerQ(x, z) < 1.6 || this.teeQ(x, z) < 2.2) return false;
    const p = this.project(x, z), ad = Math.abs(p.d);
    if (ad < this.fairwayHalf(p.s) + 6) return false;
    if (ad > this.edge(p.s, p.d >= 0 ? 1 : -1) - 7) return false;
    return this.height(x, z) > 0.9;
  }
  /** 自然群聚的椰子樹：大小、彎曲、傾斜各異，避免等距排列 */
  private placeTrees() {
    const rnd = mulberry32(this.d.trees.seed);
    const add = (x: number, z: number, kind: number, sc: number, rot: number) => {
      if (!this.okTreeSpot(x, z)) return;
      for (const t of this.trees) if (Math.hypot(t.x - x, t.z - z) < 3.2 * sc) return;
      const K = PALM_KINDS[kind];
      this.trees.push({ x, z, y: this.height(x, z), h: K.h * sc, trunkR: 0.22 * sc, canopyR: 3.4 * sc, lean: 0, rot, scale: sc,
        tx: Math.cos(rot) * K.top * sc, tz: -Math.sin(rot) * K.top * sc, kind });
    };
    for (const side of [-1, 1]) {
      let s = -20 + rnd() * 15;
      while (s < this.L + 10) {
        const fh = this.fairwayHalf(s), edge = this.edge(s, side);
        const lo = fh + 8, hi = edge - 9;
        if (hi > lo) {
          const dd = (lo + Math.pow(rnd(), 0.8) * (hi - lo)) * side;
          const c = this.pointAt(s + 12, dd);
          const n = 1 + Math.floor(rnd() * 4.5);
          // 群聚中心：樹冠朝海或朝球道外側傾
          const pj = this.pointAt(s + 13, dd), out = Math.atan2(pj[0] - c[0], pj[1] - c[1]) + side * Math.PI / 2;
          for (let k = 0; k < n; k++) {
            const a = rnd() * Math.PI * 2, r = k === 0 ? 0 : 2.5 + rnd() * 5;
            const kind = rnd() < 0.3 ? 0 : rnd() < 0.7 ? 1 : 2;
            const sc = 0.62 + rnd() * 0.62;
            const rot = kind === 2 ? out - Math.PI / 2 + (rnd() - 0.5) * 0.9 : rnd() * Math.PI * 2;
            add(c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r, kind, sc, rot);
          }
        }
        s += 16 + rnd() * 34;
      }
    }
  }
  /** 海岸岩石群（具碰撞） */
  private placeRocks() {
    const rnd = mulberry32(this.d.trees.seed * 7 + 3);
    for (const side of [-1, 1]) {
      for (let s = -30; s < this.L + 20; s += 9 + rnd() * 22) {
        const cf = this.cliff(s, side);
        if (rnd() > 0.45 + cf * 0.5) continue;
        const edge = this.edge(s, side);
        const n = 1 + Math.floor(rnd() * (3 + cf * 4));
        for (let k = 0; k < n; k++) {
          const dd = (edge - 4 + rnd() * 9) * side;
          const p = this.pointAt(s + 12 + (rnd() - 0.5) * 8, dd);
          const y = this.height(p[0], p[1]);
          if (y > 2.5) continue;
          const r = 0.7 + rnd() * (1.6 + cf * 1.6);
          this.rocks.push({ x: p[0], z: p[1], y, r, rot: rnd() * 6.28, sy: 0.55 + rnd() * 0.5 });
        }
      }
    }
  }
  /** 木製圍欄路徑（沿海岸） */
  fencePaths(): [number, number][][] {
    const out: [number, number][][] = [];
    for (const [side, s0, s1] of [[-1, -25, 60], [1, -25, 40], [1, 300, 440], [-1, 360, 440]] as [number, number, number][]) {
      const pts: [number, number][] = [];
      for (let s = s0; s <= s1; s += 2.5) {
        const e = this.edge(s, side) - 13 + 12 * this.cliff(s, side) * 0.6;
        const p = this.pointAt(s + 12, e * side);
        if (this.height(p[0], p[1]) < 0.8) { if (pts.length > 1) out.push(pts.splice(0)); else pts.length = 0; continue; }
        pts.push(p);
      }
      if (pts.length > 1) out.push(pts);
    }
    return out;
  }

  pointAt(sRaw: number, d: number): [number, number] {
    const c = this.d.centerline;
    let i = 0;
    while (i < this.segLen.length - 1 && this.cum[i + 1] < sRaw) i++;
    const t = Math.max(0, Math.min(1, (sRaw - this.cum[i]) / this.segLen[i]));
    const ax = c[i][0], az = c[i][1], dx = c[i + 1][0] - ax, dz = c[i + 1][1] - az, l = this.segLen[i];
    const px = ax + dx * t, pz = az + dz * t;
    return [px + (dz / l) * d, pz + (-dx / l) * d];
  }
}

export async function loadCourse(id: string): Promise<CourseData> {
  const r = await fetch(`data/courses/${id}.json`);
  return r.json();
}
