// ⚠ 自動產生：請修改 src/game/shot.ts，再執行 npm run sync:shared
// 三段式擊球判定（時間驅動，與 FPS 無關）與擊球參數計算
import { ClubDef, CharDef, SkillDef, Arrow } from './gameData.ts';
import { Mat } from './course.ts';
import { LaunchSpec, SimFx, launchVectors, speedForDistance, V3, TerrainLike } from './physics.ts';
import { SPIN, SPIN_SHOTS, SPIN_RULE, SKILL_SPOT, TERRAIN, TERRAIN_RULE, type SpinShotDef, type TerrainDef } from './balance.ts';
import { abilityMul, PROG, TALENTS, TALENT_RULE } from './progression.ts';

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
  /** 力量條速度倍率（控制能力：1−(控制−15)×0.01；蒼真推桿 ×0.92）。只影響客戶端操作，伺服器只驗證結果範圍 */
  speed = 1;
  get up() { return BAR.upTime / this.speed; }
  t1 = 0; t2 = 0; t3 = 0;
  power = 0; riseEnd = 0; accPos = 0;
  cancelled = false;

  start(ts: number) { this.phase = 1; this.t1 = ts; this.cancelled = false; }
  powerAt(ts: number) {
    const x = (ts - this.t1) / 1000 / this.up; // 0..2
    if (x <= 1) return x * 100;
    return Math.max(0, 200 - x * 100);
  }
  lock(ts: number) {
    this.power = Math.min(100, this.powerAt(ts));
    this.t2 = ts; this.phase = 2;
    // 鎖定後游標繼續以相同速度跑到 100%，再回程判定精準（任何力量都有完整判定時間）
    this.riseEnd = ts + (100 - this.power) / 100 * this.up * 1000;
  }
  accAt(ts: number) {
    if (ts < this.riseEnd) return this.power + (ts - this.t2) / 1000 / this.up * 100;
    return 100 - ((ts - this.riseEnd) / 1000) * BAR.accSpeed * this.speed;
  }
  rising(ts: number) { return this.phase === 2 && ts < this.riseEnd; }
  impact(ts: number) { this.t3 = ts; this.accPos = this.accAt(ts); this.phase = 3; }
  /** 每幀呼叫；回傳自動事件 */
  /** 未按第二/第三下時自動取消，讓玩家重新調整力道與球技 */
  tick(ts: number): 'cancel' | null {
    if (this.phase === 1 && (ts - this.t1) / 1000 >= this.up * 2) { this.phase = 0; this.cancelled = true; return 'cancel'; }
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

// ---------- 擊球點（連續二維座標） ----------
export interface SpinPoint { x: number; y: number }
export const SPIN_CENTER: SpinPoint = { x: 0, y: 0 };
/** 限制在單位圓內 */
export function clampSpin(p: SpinPoint): SpinPoint {
  const r = Math.hypot(p.x, p.y);
  if (!Number.isFinite(r)) return { x: 0, y: 0 };
  return r > 1 ? { x: p.x / r, y: p.y / r } : { x: p.x, y: p.y };
}
/** 旋轉強度 0~1（扣除中心死區） */
export function spinStrength(p: SpinPoint): number {
  const r = Math.min(1, Math.hypot(p.x, p.y));
  return r <= SPIN.deadzone ? 0 : (r - SPIN.deadzone) / (1 - SPIN.deadzone);
}
export const spinAngle = (p: SpinPoint) => Math.atan2(p.y, p.x) * 180 / Math.PI;
export const angDiff = (a: number, b: number) => { let d = ((a - b) % 360 + 540) % 360 - 180; return Math.abs(d); };
const SECTORS = [90, 30, 0, -30, -90, -150, 180, 150];
/** 擊球點所在的提示方向（八方向：上下左右＋四個斜向），強度為 0 時回傳 null */
export function spinSector(p: SpinPoint): number | null {
  if (spinStrength(p) <= 0) return null;
  const a = spinAngle(p);
  let best = SECTORS[0], bd = 999;
  for (const s of SECTORS) { const d = angDiff(a, s); if (d < bd) { bd = d; best = s; } }
  return best;
}
const SECTOR_NAME: Record<number, string> = { 90: '前旋', 30: '右前旋', 0: '右曲', [-30]: '右後旋', [-90]: '後旋', [-150]: '左後旋', 180: '左曲', 150: '左前旋' };
export function spinLabel(p: SpinPoint): string { const s = spinSector(p); return s === null ? '普通擊球' : SECTOR_NAME[s]; }
/** 旋轉球指令是否成立（指令、方向、強度） */
export function matchSpinShot(cmd: readonly Arrow[] | undefined, p: SpinPoint): SpinShotDef | null {
  if (!cmd || cmd.length < 2) return null;
  const sec = spinSector(p);
  if (sec === null || spinStrength(p) < SPIN_RULE.minStrength) return null;
  return SPIN_SHOTS.find(d => d.dir === sec && d.cmd.length === cmd.length && d.cmd.every((c, i) => c === cmd[i])) || null;
}
/** 依擊球點找出對應的旋轉球（輕鬆模式自動輸入指令用） */
export function spinShotFor(p: SpinPoint): SpinShotDef | null {
  const sec = spinSector(p);
  if (sec === null || spinStrength(p) < SPIN_RULE.minStrength) return null;
  return SPIN_SHOTS.find(d => d.dir === sec) || null;
}
/** 高階球技的擊球點條件 */
export function skillSpotOk(id: string, p: SpinPoint, charId = ''): boolean {
  const req = SKILL_SPOT[id];
  if (!req) return true;
  const min = charId === 'alice' ? Math.max(0, req.min - TALENTS.alice.value) : req.min;   // 艾莉絲：魔力共鳴
  return spinStrength(p) >= min && angDiff(spinAngle(p), req.dir) <= req.tol;
}
/** 天賦判定需要的比賽狀態 */
export interface TalentCtx { streak?: number; toGreen?: boolean }

// ---------- 地形（球位）：可重現，不使用隨機 ----------
export interface LieInfo {
  mat: Mat; def: TerrainDef; embed: number; severity: number;
  powerF: number; accF: number; spinF: number;
  slopeUp: number; slopeSide: number; launchAdj: number; headAdj: number;
}
/** 球位埋入程度：以球位座標（5 公分格）做整數雜湊，相同位置永遠得到相同結果 */
export function embedHash(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 20) | 0, 0x27d4eb2d) ^ Math.imul(Math.round(z * 20) | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function lieInfo(T: TerrainLike, pos: V3, heading: number, club: ClubDef): LieInfo {
  const mat = T.material(pos[0], pos[2]);
  const def = TERRAIN[Mat[mat]] || TERRAIN.FAIRWAY;
  const embed = def.embed[0] + (def.embed[1] - def.embed[0]) * embedHash(pos[0], pos[2]);
  const n = T.normal(pos[0], pos[2]);
  const ny = Math.max(0.2, n[1]);
  const d = [Math.sin(heading), Math.cos(heading)], r = [Math.cos(heading), -Math.sin(heading)];
  const slopeUp = -(n[0] * d[0] + n[2] * d[1]) / ny;      // 前方上坡為正
  const slopeSide = (n[0] * r[0] + n[2] * r[1]) / ny;     // 地面向右下降為正（球往右偏）
  const putt = club.type === 'putter';
  const tbl = TERRAIN_RULE.club[Mat[mat]];
  const clubPen = tbl ? (tbl[club.id] ?? tbl[club.type] ?? 0) : 0;
  const sev = putt ? 0 : Math.max(0, Math.min(1, embed * TERRAIN_RULE.embedW + clubPen + Math.abs(slopeUp) * TERRAIN_RULE.slopeW * 0.5 + Math.abs(slopeSide) * TERRAIN_RULE.slopeW));
  const powerF = putt ? 1 : def.power[1] - (def.power[1] - def.power[0]) * sev;
  return {
    mat, def, embed, severity: sev, powerF,
    accF: putt ? 1 : def.acc * (1 - TERRAIN_RULE.accSeverity * sev),
    spinF: putt ? 0 : def.spin * (1 - TERRAIN_RULE.spinSeverity * sev),
    slopeUp, slopeSide,
    launchAdj: putt ? 0 : Math.atan(slopeUp) * 180 / Math.PI * TERRAIN_RULE.slopeLaunch,
    headAdj: putt ? 0 : Math.atan(slopeSide) / (Math.PI / 4) * TERRAIN_RULE.sideSlopeDeg * Math.PI / 180,   // tan＝1（45° 側坡）→ 偏 sideSlopeDeg 度
  };
}
/** 沒有地形資料時（平地、無埋入）的球位 */
export function flatLie(mat: Mat): LieInfo {
  const def = TERRAIN[Mat[mat]] || TERRAIN.FAIRWAY;
  return { mat, def, embed: 0, severity: 0, powerF: def.power[1], accF: def.acc, spinF: def.spin, slopeUp: 0, slopeSide: 0, launchAdj: 0, headAdj: 0 };
}

export interface Zones { perfect: number; great: number; good: number; miss: number }
export function zonesFor(club: ClubDef, ch: CharDef, lie: Mat | LieInfo, over: boolean, accItem: boolean, spinR = 0, tal?: TalentCtx): Zones {
  const am = abilityMul(ch.stats);
  const li = typeof lie === 'number' ? flatLie(lie) : lie;
  const sr = club.type === 'putter' ? 0 : Math.max(0, Math.min(1, spinR));
  let accF = li.accF;
  if (ch.id === 'kain' && li.mat === Mat.ROUGH) accF = 1 - (1 - accF) * (1 - TALENTS.kain.value);       // 凱恩：冷靜判斷
  let p = BAR.perfectHalf * club.accMul * am.acc * accF;
  if (ch.id === 'haneu' && club.type !== 'putter' && (tal?.streak || 0) >= TALENT_RULE.haneuStreak) p *= 1 + TALENTS.haneu.value;   // 晴羽：陽光節奏
  if (over) p *= 0.65;
  if (accItem) p *= 1.6;
  p *= 1 - SPIN.perfectShrink * sr;
  const great = Math.max(p + 0.4, (p + 1.6 + PROG.greatPad) * (1 - SPIN.greatShrink * sr));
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
const GRADE_RANK: Record<Grade, number> = { PERFECT: 4, GREAT: 3, GOOD: 2, MISS: 1, BAD: 0 };
export const gradeAtLeast = (g: Grade, need: Grade) => GRADE_RANK[g] >= GRADE_RANK[need];

export interface ShotParams {
  pos: V3; heading: number; club: ClubDef; ch: CharDef; lie: Mat;
  power: number; accOffset: number; zones: Zones; skill: SkillDef | null;
  windFeather: boolean;
  li?: LieInfo;               // 球位（地形、埋入、坡度）；未提供時以平地計算
  spin?: SpinPoint;           // 擊球點
  spinCmd?: readonly Arrow[]; // 旋轉球方向指令（沒有選擇高階球技時）
  easy?: boolean;             // 輕鬆模式（降低旋轉球精準度要求）
  tal?: TalentCtx;            // 天賦判定用的比賽狀態
}
export interface ShotPlan {
  vel: V3; spin: V3; fx: SimFx; grade: Grade; distTarget: number;
  skill: SkillDef | null;       // 實際成立的高階球技
  spinShot: SpinShotDef | null; // 實際成立的旋轉球
  spinR: number;                // 旋轉強度 0~1
}

export function planShot(sp: ShotParams): ShotPlan {
  const { club, ch } = sp;
  const putt = club.type === 'putter';
  const li = sp.li || flatLie(sp.lie);
  const grade = gradeOf(sp.accOffset, sp.zones);
  const over = sp.power > BAR.overStart;
  const am = abilityMul(ch.stats);
  const powerMul = putt ? 1 : am.power;
  let powerF = li.powerF;
  if (ch.id === 'leon' && (li.mat === Mat.BUNKER || li.mat === Mat.BEACH || li.mat === Mat.DEEP)) powerF = 1 - (1 - powerF) * (1 - TALENTS.leon.value);   // 里昂：逆境反擊
  let dist = club.maxDist * powerMul * (sp.power / 100) * powerF * (over ? 1.04 : 1);
  const spec: LaunchSpec = { launchDeg: club.launch, backspinRpm: club.spin * am.spin * (putt ? 0 : li.spinF) };
  const fx: SimFx = { windScale: sp.windFeather ? 0 : 1 };
  let speedMul = 1;
  let headingErr = 0;
  const e = Math.max(0, Math.abs(sp.accOffset) - sp.zones.perfect);
  const sgn = sp.accOffset > 0 ? -1 : 1; // 太早→左拉，太晚→右推
  headingErr = sgn * e * (putt ? 0.35 : 0.75) * Math.PI / 180;
  let side = sgn * e * (putt ? 0 : 22);
  if (grade === 'BAD') { dist *= 0.55; headingErr += sgn * 7 * Math.PI / 180; side *= 1.5; }
  if (grade === 'MISS') dist *= 0.9;
  if (ch.id === 'sena' && !putt && sp.tal?.toGreen) { headingErr *= 1 - TALENTS.sena.value; side *= 1 - TALENTS.sena.value; }   // 星奈：星光瞄準
  const wood = club.type === 'wood';
  if (ch.id === 'leo' && wood && grade === 'PERFECT' && sp.power >= TALENT_RULE.leoPower) dist *= 1 + TALENTS.leo.value;          // 雷歐：烈焰重擊
  if (ch.id === 'futo') { fx.crossWind = 1 - TALENTS.futo.value; fx.heading = sp.heading; }                                       // 風斗：御風之翼

  const pt = putt ? SPIN_CENTER : clampSpin(sp.spin || SPIN_CENTER);
  const spinR = putt ? 0 : spinStrength(pt);
  let sk = grade === 'PERFECT' && !putt ? sp.skill : null;
  if (sk && !skillSpotOk(sk.id, pt, ch.id)) sk = null;
  if (sk) {
    switch (sk.id) {
      case 'comet': spec.launchDeg += 14; fx.dive = true; speedMul = 1.1; break;
      case 'thunder': spec.launchDeg = Math.max(4, spec.launchDeg - 5); fx.windScale = (fx.windScale ?? 1) * 0.3; speedMul = 1.06; spec.backspinRpm *= 0.55; break;
      case 'dragon': spec.topspin = true; spec.backspinRpm = 2600; spec.launchDeg -= 2; break;
      case 'ice': spec.backspinRpm *= 2.6; spec.launchDeg += 5; speedMul = 1.04; break;
      case 'cycloneL': side = -240 * am.curve; break;
      case 'cycloneR': side = 240 * am.curve; break;
      case 'swallow': spec.launchDeg *= 0.42; spec.backspinRpm *= 0.45; speedMul = 1.03; break;
      case 'starfall': spec.launchDeg += 24; speedMul = 1.16; break;
      case 'fish': spec.launchDeg = Math.max(5, spec.launchDeg - 5); fx.waterSkip = true; break;
      case 'aurora': fx.windScale = (fx.windScale ?? 1) * 0.35; headingErr = 0; side = 0; break;
      case 'wing': speedMul = 1.22; break;
    }
  }
  // 旋轉球：沒有成立高階球技時才判定（指令、方向、強度、精準度、球桿、球位）
  let spinShot: SpinShotDef | null = null;
  if (!putt && !sp.skill && sp.spinCmd && SPIN_RULE.lies.includes(Mat[li.mat]) && gradeAtLeast(grade, sp.easy ? SPIN_RULE.easyGrade : SPIN_RULE.grade)) {
    spinShot = matchSpinShot(sp.spinCmd, pt);
  }
  spec.sideSpin = side;   // 時機誤差造成的側旋不受曲球能力放大（曲球能力只影響刻意的曲球）
  // 初速以「未加擊球點」的球路校正（擊球點只改變旋轉與仰角，因此前旋滾得更遠、後旋停得更快）
  const key = `${club.id}|${spec.launchDeg.toFixed(1)}|${Math.round(spec.backspinRpm)}|${spec.topspin ? 1 : 0}|${putt}`;
  const baseSpec = { ...spec, sideSpin: 0 };
  let speed = speedForDistance(key, baseSpec, dist, putt) * speedMul;
  if (ch.id === 'ruri' && wood && grade === 'PERFECT') speed *= 1 + TALENTS.ruri.value;                                         // 琉璃：疾風加速
  const ls: LaunchSpec = { ...spec, launchDeg: spec.launchDeg + li.launchAdj };
  if (spinR > 0) {
    const a = Math.atan2(pt.y, pt.x);
    let eff = spinR * li.spinF * (spinShot ? SPIN.shotBoost : 1);
    if (ch.id === 'shalin' && spinShot?.kind === 'compound') eff *= 1 + TALENTS.shalin.value;                                      // 夏琳：海風舞步
    const sx = Math.cos(a) * eff;
    let sy = Math.sin(a) * eff;
    if (ch.id === 'yukine' && spinShot && sy < 0) sy *= 1 + TALENTS.yukine.value;                                                // 雪音：冰晶凝止
    if (ch.id === 'shota' && spinShot && sy > 0) fx.rollMul = 1 + TALENTS.shota.value;                                            // 翔太：熱血衝鋒
    const curveK = am.curve, spinK = am.spin;
    ls.sideSpin = (ls.sideSpin || 0) + sx * SPIN.sideRadMax * curveK;
    if (sy < 0) {
      if (ls.topspin) ls.backspinRpm *= Math.max(0, 1 + sy * spinK);
      else ls.backspinRpm *= 1 + SPIN.backAdd * -sy * spinK;
      ls.launchDeg += SPIN.launchBack * -sy;
    } else if (sy > 0) {
      if (ls.topspin) ls.backspinRpm *= 1 + 0.4 * sy * spinK;
      else {
        const b = ls.backspinRpm * (1 - SPIN.topCut * Math.min(1, club.spin / SPIN.topRefRpm) * sy * spinK);   // 低旋轉的木桿削減較少，避免失去升力
        if (b >= 0) ls.backspinRpm = b;
        else { ls.topspin = true; ls.backspinRpm = Math.min(-b, SPIN.topRpmMax * Math.min(1, sy * spinK)); }
      }
      ls.launchDeg += SPIN.launchTop * sy * Math.min(1, club.spin / SPIN.topRefRpm);
    }
    ls.launchDeg = Math.max(2, ls.launchDeg);
  }
  const { vel, spin } = launchVectors(speed, sp.heading + headingErr + li.headAdj, ls);
  return { vel, spin, fx, grade, distTarget: dist, skill: sk, spinShot, spinR };
}
