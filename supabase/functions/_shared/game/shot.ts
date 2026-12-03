// ⚠ 自動產生：請修改 src/game/shot.ts，再執行 npm run sync:shared
// 三段式擊球判定（時間驅動，與 FPS 無關）與擊球參數計算
import { ClubDef, CharDef, SkillDef } from './gameData.ts';
import { Mat, MAT_PROPS } from './course.ts';
import { LaunchSpec, SimFx, launchVectors, speedForDistance, V3 } from './physics.ts';

export type Grade = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS' | 'BAD';

export const BAR = {
  upTime: 1.8,        // 0→100% 所需秒數
  accSpeed: 66,        // 回程速度（%/秒）
  center: 10,          // 精準中心
  perfectHalf: 2,      // 完美區 8~12%
  overStart: 95,       // 超力區
};

export class ShotMeter {
  phase: 0 | 1 | 2 | 3 = 0;
  t1 = 0; t2 = 0; t3 = 0;
  power = 0; riseEnd = 0; accPos = 0;
  cancelled = false;

  start(ts: number) { this.phase = 1; this.t1 = ts; this.cancelled = false; }
  powerAt(ts: number) {
    const x = (ts - this.t1) / 1000 / BAR.upTime; // 0..2
    if (x <= 1) return x * 100;
    return Math.max(0, 200 - x * 100);
  }
  lock(ts: number) {
    this.power = Math.min(100, this.powerAt(ts));
    this.t2 = ts; this.phase = 2;
    // 鎖定後游標繼續以相同速度跑到 100%，再回程判定精準（任何力量都有完整判定時間）
    this.riseEnd = ts + (100 - this.power) / 100 * BAR.upTime * 1000;
  }
  accAt(ts: number) {
    if (ts < this.riseEnd) return this.power + (ts - this.t2) / 1000 / BAR.upTime * 100;
    return 100 - ((ts - this.riseEnd) / 1000) * BAR.accSpeed;
  }
  rising(ts: number) { return this.phase === 2 && ts < this.riseEnd; }
  impact(ts: number) { this.t3 = ts; this.accPos = this.accAt(ts); this.phase = 3; }
  /** 每幀呼叫；回傳自動事件 */
  /** 未按第二/第三下時自動取消，讓玩家重新調整力道與球技 */
  tick(ts: number): 'cancel' | null {
    if (this.phase === 1 && (ts - this.t1) / 1000 >= BAR.upTime * 2) { this.phase = 0; this.cancelled = true; return 'cancel'; }
    if (this.phase === 2 && this.accAt(ts) <= -8) { this.phase = 0; this.cancelled = true; return 'cancel'; }
    return null;
  }
  cursor(ts: number) {
    if (this.phase === 1) return this.powerAt(ts);
    if (this.phase === 2) return this.accAt(ts);
    if (this.phase === 3) return this.accPos;
    return 0;
  }
}

export interface Zones { perfect: number; great: number; good: number; miss: number }
export function zonesFor(club: ClubDef, ch: CharDef, lie: Mat, over: boolean, accItem: boolean): Zones {
  const st = ch.stats;
  let p = BAR.perfectHalf * club.accMul * (0.85 + st.accuracy * 0.02) * MAT_PROPS[lie].accLie;
  if (over) p *= 0.65;
  if (accItem) p *= 1.6;
  const great = p + 1.6 + st.control * 0.22;
  return { perfect: p, great, good: great + 2.6, miss: great + 5.5 };
}
export function gradeOf(off: number, z: Zones): Grade {
  const a = Math.abs(off);
  if (a <= z.perfect) return 'PERFECT';
  if (a <= z.great) return 'GREAT';
  if (a <= z.good) return 'GOOD';
  if (a <= z.miss) return 'MISS';
  return 'BAD';
}

export interface ShotParams {
  pos: V3; heading: number; club: ClubDef; ch: CharDef; lie: Mat;
  power: number; accOffset: number; zones: Zones; skill: SkillDef | null;
  windFeather: boolean;
}
export interface ShotPlan { vel: V3; spin: V3; fx: SimFx; grade: Grade; distTarget: number; }

export function planShot(sp: ShotParams): ShotPlan {
  const { club, ch, lie } = sp;
  const putt = club.type === 'putter';
  const grade = gradeOf(sp.accOffset, sp.zones);
  const mp = MAT_PROPS[lie];
  let lieF = putt ? 1 : mp.lie;
  if (lie === Mat.BUNKER && club.id === 'SW') lieF = 0.9;
  const over = sp.power > BAR.overStart;
  const powerMul = putt ? 1 : 1 + (ch.stats.power - 5) * 0.018;
  let dist = club.maxDist * powerMul * (sp.power / 100) * lieF * (over ? 1.04 : 1);
  const spec: LaunchSpec = { launchDeg: club.launch, backspinRpm: club.spin * (0.85 + ch.stats.spin * 0.03) * (putt ? 0 : mp.spinKeep) };
  const fx: SimFx = { windScale: sp.windFeather ? 0 : 1 };
  let speedMul = 1;
  let headingErr = 0;
  const e = Math.max(0, Math.abs(sp.accOffset) - sp.zones.perfect);
  const sgn = sp.accOffset > 0 ? -1 : 1; // 太早→左拉，太晚→右推
  headingErr = sgn * e * (putt ? 0.35 : 0.75) * Math.PI / 180;
  let side = sgn * e * (putt ? 0 : 22);
  if (grade === 'BAD') { dist *= 0.55; headingErr += sgn * 7 * Math.PI / 180; side *= 1.5; }
  if (grade === 'MISS') dist *= 0.9;

  const sk = grade === 'PERFECT' ? sp.skill : null;
  if (sk && !putt) {
    switch (sk.id) {
      case 'comet': spec.launchDeg += 14; fx.dive = true; speedMul = 1.1; break;
      case 'thunder': spec.launchDeg = Math.max(4, spec.launchDeg - 5); fx.windScale = (fx.windScale ?? 1) * 0.3; speedMul = 1.06; spec.backspinRpm *= 0.55; break;
      case 'dragon': spec.topspin = true; spec.backspinRpm = 2600; spec.launchDeg -= 2; break;
      case 'ice': spec.backspinRpm *= 2.6; spec.launchDeg += 5; speedMul = 1.04; break;
      case 'cycloneL': side = -240; break;
      case 'cycloneR': side = 240; break;
      case 'swallow': spec.launchDeg *= 0.42; spec.backspinRpm *= 0.45; speedMul = 1.03; break;
      case 'starfall': spec.launchDeg += 24; speedMul = 1.16; break;
      case 'fish': spec.launchDeg = Math.max(5, spec.launchDeg - 5); fx.waterSkip = true; break;
      case 'aurora': fx.windScale = (fx.windScale ?? 1) * 0.35; headingErr = 0; side = 0; break;
      case 'wing': speedMul = 1.22; break;
    }
  }
  spec.sideSpin = side * (0.8 + ch.stats.curve * 0.04);
  const key = `${club.id}|${spec.launchDeg.toFixed(1)}|${Math.round(spec.backspinRpm)}|${spec.topspin ? 1 : 0}|${putt}`;
  const baseSpec = { ...spec, sideSpin: 0 };
  const speed = speedForDistance(key, baseSpec, dist, putt) * speedMul;
  const { vel, spin } = launchVectors(speed, sp.heading + headingErr, spec);
  return { vel, spin, fx, grade, distTarget: dist };
}
