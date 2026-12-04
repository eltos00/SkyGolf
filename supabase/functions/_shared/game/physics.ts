// ⚠ 自動產生：請修改 src/game/physics.ts，再執行 npm run sync:shared
// 固定時間步進高爾夫球物理（240Hz）。飛行、落地、反彈、滾動為同一連續模擬。
// 給定相同輸入必得相同結果（無亂數），可供伺服器權威驗證與客戶端重播。
import { Hole, Mat, MAT_PROPS } from './course.ts';
import { SPIN_PHYS } from './balance.ts';

export const R = 0.02135;
const DT = 1 / 240;
const G = 9.81;
const KD = 0.5 * 1.225 * 0.00143 / 0.0459; // 阻力係數前置量
const CUP_R = 0.054;

export type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export interface SimFx {
  windScale?: number; dive?: boolean; waterSkip?: boolean;
  crossWind?: number; heading?: number;   // 側風倍率（垂直擊球方向的風分量），風斗天賦
  rollMul?: number;                        // 地面滾動距離倍率（滾動阻力 ÷ rollMul），翔太天賦
}
export interface SimInput {
  pos: V3; vel: V3; spin: V3; wind: [number, number]; fx?: SimFx;
  terrain: TerrainLike; trees?: boolean; maxT?: number;
}
export interface TerrainLike {
  height(x: number, z: number): number;
  normal(x: number, z: number): V3;
  material(x: number, z: number): Mat;
  cup?: { x: number; z: number; y: number };
  trees?: Hole['trees'];
  rocks?: Hole['rocks'];
  waterLevel: number;
}
export type SimEvent = { t: number; type: 'bounce' | 'tree' | 'lip' | 'cup' | 'water' | 'ob' | 'skip' | 'pin' | 'rest' | 'apex'; p: V3; mat?: Mat; speed?: number };
export interface SimResult {
  samples: Float32Array; // 每 1/60 秒一筆 x,y,z
  sampleDt: number; events: SimEvent[]; end: 'rest' | 'cup' | 'water' | 'ob';
  final: V3; carry: number; total: number; apex: number; lastLand: V3; duration: number;
}

export function simulate(inp: SimInput): SimResult {
  const T = inp.terrain;
  let p: V3 = [...inp.pos]; let v: V3 = [...inp.vel]; let w: V3 = [...inp.spin];
  const fx = inp.fx || {};
  const windScale = fx.windScale ?? 1;
  const wind: V3 = [inp.wind[0] * windScale, 0, inp.wind[1] * windScale];
  if (fx.crossWind !== undefined && fx.heading !== undefined) {
    // 側風分量（垂直擊球方向）乘上倍率，順逆風分量不變
    const dx = Math.sin(fx.heading), dz = Math.cos(fx.heading), al = wind[0] * dx + wind[2] * dz;
    wind[0] = al * dx + (wind[0] - al * dx) * fx.crossWind; wind[2] = al * dz + (wind[2] - al * dz) * fx.crossWind;
  }
  const rollMul = fx.rollMul ?? 1;
  const out: number[] = [p[0], p[1], p[2]];
  const events: SimEvent[] = [];
  let state: 'air' | 'roll' = 'air';
  let t = 0, acc = 0, apexY = p[1], firstLand: V3 | null = null;
  let lastLand: V3 = [...p];
  let diveDone = false, skips = 0, lipCool = 0, apexLogged = false;
  const start: V3 = [...p];
  const maxT = inp.maxT ?? 40;
  let end: SimResult['end'] = 'rest';
  const trees = inp.trees !== false ? T.trees || [] : [];
  const rocks = inp.trees !== false ? T.rocks || [] : [];
  // 岩石：以扁球近似碰撞
  const hitRocks = (): boolean => {
    for (const rk of rocks) {
      const dx = p[0] - rk.x, dz = p[2] - rk.z;
      if (Math.abs(dx) > rk.r + 1 || Math.abs(dz) > rk.r + 1) continue;
      const cy = rk.y + rk.r * rk.sy * 0.25, ry = rk.r * rk.sy;
      const dy = (p[1] - cy) * (rk.r / ry);
      const dist = Math.hypot(dx, dy, dz);
      if (dist < rk.r * 0.92 + R) {
        const n = norm([dx, dy, dz]);
        const vn = dot(v, n);
        if (vn < 0) { v = sub3(v, mul(n, 1.55 * vn)); v = mul(v, 0.8); w = mul(w, 0.5); }
        const push = rk.r * 0.92 + R - dist; p = add(p, mul(n, push));
        return vn < -0.5;
      }
    }
    return false;
  };
  const cup = T.cup;

  const finish = (e: SimResult['end']) => { end = e; };

  outer: while (t < maxT) {
    const speed = len(v);
    const sub = state === 'air' ? Math.max(1, Math.ceil(speed * DT / 0.12)) : 1;
    const dt = DT / sub;
    for (let k = 0; k < sub; k++) {
      if (state === 'air') {
        const ground = T.height(p[0], p[2]);
        const hgt = p[1] - ground;
        const wf = Math.min(1, Math.max(0.25, hgt / 10));
        const vr = sub3(v, mul(wind, wf));
        const s = len(vr);
        const S = (R * len(w)) / Math.max(s, 0.1);
        const Cd = 0.23 + 0.12 * Math.min(S, 0.3);
        const Cl = Math.min(0.34, 0.54 * Math.pow(S, 0.4));
        let a: V3 = [0, -G, 0];
        a = add(a, mul(vr, -KD * Cd * s));
        if (len(w) > 1 && s > 0.5) {
          const dir = norm(cross(w, vr));
          a = add(a, mul(dir, KD * Cl * s * s));
        }
        v = add(v, mul(a, dt));
        p = add(p, mul(v, dt));
        w = mul(w, Math.exp(-dt / SPIN_PHYS.airDecay));
        if (p[1] > apexY) apexY = p[1];
        if (v[1] < 0 && !apexLogged) { apexLogged = true; events.push({ t, type: 'apex', p: [...p] }); }
        if (fx.dive && !diveDone && v[1] < 0) {
          diveDone = true; v = [v[0] * 0.28, -Math.max(26, len(v) * 0.9), v[2] * 0.28]; w = [0, 0, 0];
        }
        // 樹木
        for (const tr of trees) {
          const ty = p[1] - tr.y;
          const fr = Math.max(0, Math.min(1, ty / tr.h)) ** 2;
          const dx = p[0] - (tr.x + tr.tx * fr), dz = p[2] - (tr.z + tr.tz * fr);
          if (Math.abs(dx) > 6 || Math.abs(dz) > 6) continue;
          const hd = Math.hypot(dx, dz);
          if (ty > 0 && ty < tr.h * 0.92 && hd < tr.trunkR + R) {
            const n: V3 = [dx / hd, 0, dz / hd];
            const vn = dot(v, n);
            if (vn < 0) { v = sub3(v, mul(n, 1.45 * vn)); v = mul(v, 0.55); events.push({ t, type: 'tree', p: [...p] }); }
          }
          const cy = tr.y + tr.h, cdx = Math.hypot(p[0] - tr.x - tr.tx, p[2] - tr.z - tr.tz), cdy = p[1] - cy;
          if (cdx < tr.canopyR && cdy < 0.6 && cdy > -2.2) { v = mul(v, Math.exp(-dt * 3.2)); v[1] -= dt * 4; }
        }
        if (hitRocks()) events.push({ t, type: 'tree', p: [...p] });
        // 旗桿
        if (cup && !firstLand) {
          const dx = p[0] - cup.x, dz = p[2] - cup.z, hd = Math.hypot(dx, dz);
          if (hd < 0.025 + R && p[1] - cup.y < 2.3 && p[1] - cup.y > 0.05) {
            v = [-v[0] * 0.15, v[1] * 0.5, -v[2] * 0.15]; events.push({ t, type: 'pin', p: [...p] });
          }
        }
        // 界外 / 水域
        const m = T.material(p[0], p[2]);
        if (m === Mat.OB && p[1] < ground + 30) { events.push({ t, type: 'ob', p: [...p] }); finish('ob'); break outer; }
        if (ground < T.waterLevel && p[1] - R <= T.waterLevel) {
          const vn = -v[1], vh = Math.hypot(v[0], v[2]);
          if (fx.waterSkip && skips < 3 && vh > 14 && vn < vh * 0.45) {
            skips++; p[1] = T.waterLevel + R; v = [v[0] * 0.8, vn * 0.55, v[2] * 0.8];
            events.push({ t, type: 'skip', p: [...p] }); continue;
          }
          events.push({ t, type: 'water', p: [...p] }); finish('water'); break outer;
        }
        if (ground >= T.waterLevel) lastLand = [p[0], ground, p[2]];
        if (p[1] - R <= ground) {
          // 直接入洞
          if (cup) {
            const hd = Math.hypot(p[0] - cup.x, p[2] - cup.z);
            if (hd < CUP_R && Math.hypot(v[0], v[2]) < 6) { p = [cup.x, cup.y - 0.05, cup.z]; events.push({ t, type: 'cup', p: [...p] }); finish('cup'); break outer; }
          }
          const n = T.normal(p[0], p[2]);
          p[1] = ground + R;
          const vn = dot(v, n);
          if (vn < 0) {
            const mp = MAT_PROPS[m];
            if (!firstLand) firstLand = [...p];
            const vt = sub3(v, mul(n, vn));
            // 接觸點速度 = vt + w × (-R n)
            const rc = mul(n, -R);
            const u = add(vt, cross(w, rc));
            const ul = len(u);
            let dvt: V3 = [0, 0, 0];
            if (ul > 1e-4) {
              const mag = Math.min(mp.grip * (1 + mp.e) * -vn, (2 / 7) * ul);
              dvt = mul(u, -mag / ul);
            }
            let vt2 = add(vt, dvt);
            w = add(w, mul(cross(rc, dvt), 5 / (2 * R * R)));
            // 側旋：落地時沿地面轉向（正值向右）
            const wn = dot(w, n);
            if (Math.abs(wn) > 1) {
              const ang = Math.max(-SPIN_PHYS.sideBounceMax, Math.min(SPIN_PHYS.sideBounceMax, wn * SPIN_PHYS.sideBounce * mp.grip / 0.42));
              vt2 = add(mul(vt2, Math.cos(ang)), mul(cross(n, vt2), Math.sin(ang)));
            }
            const e = mp.e * (1 - Math.min(0.55, -vn / 45));
            let vn2 = -vn * e;
            if (-vn < 1.6) vn2 = 0;
            v = add(vt2, mul(n, vn2));
            if (m === Mat.BUNKER || m === Mat.BEACH) v = mul(v, 0.45);
            events.push({ t, type: 'bounce', p: [...p], mat: m, speed: -vn });
            if (vn2 < 0.9) { state = 'roll'; v = sub3(v, mul(n, dot(v, n))); }
          }
        }
      } else {
        // 滾動
        const ground = T.height(p[0], p[2]);
        const n = T.normal(p[0], p[2]);
        const m = T.material(p[0], p[2]);
        if (m === Mat.OB) { events.push({ t, type: 'ob', p: [...p] }); finish('ob'); break outer; }
        if (ground < T.waterLevel) { events.push({ t, type: 'water', p: [...p] }); finish('water'); break outer; }
        lastLand = [p[0], ground, p[2]];
        if (hitRocks() && len(v) > 2) { state = 'air'; }
        const mp = MAT_PROPS[m];
        const gt = sub3([0, -G, 0], mul(n, -G * n[1]));
        let a = mul(gt, 5 / 7);
        const sp = len(v);
        const fr = mp.roll * G * n[1] / rollMul;
        if (sp > 1e-3) a = add(a, mul(v, -fr / sp));
        const vNew = add(v, mul(a, dt));
        const v0 = v;
        // 防止摩擦造成反向
        if (sp > 1e-3 && dot(vNew, v) < 0 && len(gt) * 5 / 7 < fr) v = [0, 0, 0]; else v = vNew;
        v = sub3(v, mul(n, dot(v, n)));
        // 純滾動部分的速度變化同步到角速度（維持滾動條件，不額外產生打滑）
        w = add(w, mul(cross(n, sub3(v, v0)), 1 / R));
        // 旋轉與地面打滑：接觸點速度 u = v + w × (−R n)，以動摩擦消除打滑
        // 後旋 → 減速並可能向後回滾；前旋 → 推動球向前滾。摩擦只會消耗能量，不會無限加速
        {
          const rc = mul(n, -R);
          const u = add(v, cross(w, rc));
          const ul = len(u);
          if (ul > 0.01) {
            const mag = Math.min(mp.grip * SPIN_PHYS.rollGrip * G * n[1] * dt, ul * 2 / 7);
            const dv2 = mul(u, -mag / ul);
            v = add(v, dv2); v = sub3(v, mul(n, dot(v, n)));
            w = add(w, mul(cross(rc, dv2), 5 / (2 * R * R)));
          }
          // 側旋（沿地面法線的分量）：滾動中持續轉向並衰減
          const wn = dot(w, n);
          if (Math.abs(wn) > 0.5) {
            const ang = wn * SPIN_PHYS.sideRoll * dt * Math.min(1, len(v));
            v = add(mul(v, Math.cos(ang)), mul(cross(n, v), Math.sin(ang)));
            w = sub3(w, mul(n, wn * (1 - Math.exp(-dt * SPIN_PHYS.sideDecay))));
          }
        }
        p = add(p, mul(v, dt));
        const g2 = T.height(p[0], p[2]);
        if (p[1] - R > g2 + 0.04 && len(v) > 4) { state = 'air'; }
        else p[1] = g2 + R;
        // 球洞
        if (cup) {
          const dx = p[0] - cup.x, dz = p[2] - cup.z, hd = Math.hypot(dx, dz);
          lipCool = Math.max(0, lipCool - dt);
          if (hd < CUP_R) {
            const vh = Math.hypot(v[0], v[2]);
            const off = hd / CUP_R;
            const maxV = 1.45 * Math.sqrt(Math.max(0, 1 - off * off)) + 0.25;
            if (vh < maxV) { p = [cup.x, cup.y - 0.05, cup.z]; events.push({ t, type: 'cup', p: [...p] }); finish('cup'); break outer; }
            if (lipCool <= 0) {
              lipCool = 0.3;
              const side = (dx * v[2] - dz * v[0]) >= 0 ? 1 : -1;
              const ang = side * 0.5 * (1 - off) + side * 0.08;
              const c = Math.cos(ang), s2 = Math.sin(ang);
              v = [(v[0] * c - v[2] * s2) * 0.82, 0, (v[0] * s2 + v[2] * c) * 0.82];
              events.push({ t, type: 'lip', p: [...p] });
            }
          }
        }
        if (len(v) < 0.03 && len(add(v, cross(w, mul(n, -R)))) < 0.08) {
          const hold = len(gt) * 5 / 7 <= fr * 1.05;
          if (hold) { v = [0, 0, 0]; events.push({ t, type: 'rest', p: [...p] }); finish('rest'); break outer; }
        }
      }
    }
    t += DT;
    acc += DT;
    if (acc >= 1 / 60 - 1e-9) { acc -= 1 / 60; out.push(p[0], p[1], p[2]); }
  }
  out.push(p[0], p[1], p[2]);
  const carryP = firstLand || p;
  return {
    samples: new Float32Array(out), sampleDt: 1 / 60, events, end, final: p,
    carry: Math.hypot(carryP[0] - start[0], carryP[2] - start[2]),
    total: Math.hypot(p[0] - start[0], p[2] - start[2]), apex: apexY - start[1], lastLand, duration: t,
  };
}
function sub3(a: V3, b: V3): V3 { return sub(a, b); }

// ---------- 擊球參數 → 初速 ----------
export const flatTerrain = (mat: Mat): TerrainLike => ({
  height: () => 0, normal: () => [0, 1, 0], material: () => mat, waterLevel: -100,
});

export interface LaunchSpec { launchDeg: number; backspinRpm: number; sideSpin?: number; topspin?: boolean }

export function launchVectors(speed: number, heading: number, spec: LaunchSpec) {
  const L = spec.launchDeg * Math.PI / 180;
  const d: V3 = [Math.sin(heading), 0, Math.cos(heading)];
  const right: V3 = [Math.cos(heading), 0, -Math.sin(heading)];
  const vel: V3 = [d[0] * Math.cos(L) * speed, Math.sin(L) * speed, d[2] * Math.cos(L) * speed];
  const ws = spec.backspinRpm * Math.PI / 30;
  let spin: V3 = mul(right, spec.topspin ? ws : -ws);
  spin = add(spin, [0, spec.sideSpin || 0, 0]);
  return { vel, spin };
}

const calCache = new Map<string, { sp: number[]; dist: number[] }>();
/** 以平地模擬校正：找出使總距離=dist 的初速 */
export function speedForDistance(key: string, spec: LaunchSpec, dist: number, putt = false): number {
  let tab = calCache.get(key);
  if (!tab) {
    const sp: number[] = [], ds: number[] = [];
    const mat = putt ? Mat.GREEN : Mat.FAIRWAY;
    const maxS = putt ? 14 : 95;
    for (let i = 0; i <= 40; i++) {
      const s = (maxS * i) / 40;
      const { vel, spin } = launchVectors(s, 0, spec);
      const r = simulate({ pos: [0, R, 0], vel, spin, wind: [0, 0], terrain: flatTerrain(mat), trees: false, maxT: 25 });
      sp.push(s); ds.push(r.total);
    }
    tab = { sp, dist: ds }; calCache.set(key, tab);
  }
  const { sp, dist: ds } = tab;
  for (let i = 1; i < ds.length; i++) {
    if (ds[i] >= dist) {
      const f = (dist - ds[i - 1]) / Math.max(1e-6, ds[i] - ds[i - 1]);
      return sp[i - 1] + f * (sp[i] - sp[i - 1]);
    }
  }
  return sp[sp.length - 1];
}
