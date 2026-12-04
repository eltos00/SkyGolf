// ⚠ 自動產生：請修改 src/game/rules.ts，再執行 npm run sync:shared
// 擊球規則（純函式，無 Babylon／DOM 依賴）
// 前端單機與伺服器（Supabase Edge Function sg-shot）共用同一份程式：
//   scripts/sync-shared.mjs 會把本檔與 course／physics／shot／gameData 複製到 supabase/functions/_shared/game/
// 線上對戰時以伺服器計算的結果為準，客戶端只播放伺服器回傳的軌跡取樣點。
import { Hole, Mat } from './course.ts';
import { R, simulate, type SimResult, type V3 } from './physics.ts';
import { BAR, planShot, zonesFor, lieInfo, clampSpin, spinStrength, type Grade, type SpinPoint } from './shot.ts';
import { CLUBS, SKILLS, charById, charWithStats, type ClubDef, type Arrow } from './gameData.ts';
import { abilityMul, TALENT_RULE, type Stat5 } from './progression.ts';
import { evalShotBonus, accumulate, curvedAround, normStats, type BonusEvent, type MatchStats } from './bonus.ts';
import { GP, ONLINE_RULE, MATCH_RULES, type MatchKind } from './balance.ts';

export const PUTT_RANGES = [5, 10, 20, 30];
/** 放棄門檻：超過標準桿 +6 自動放棄 */
export const giveUpAt = (par: number) => par + 6;

/** 線上擊球指令：只送玩家的操作，所有結果（含球技是否成立、獎金）由伺服器計算 */
export interface ShotInput {
  clubId: string; heading: number; power: number; accPos: number; puttRange: number;
  spinX?: number; spinY?: number;          // 擊球點（單位圓內）
  cmd?: Arrow[];                           // 力量鎖定後輸入的方向指令序列
  skillId?: string | null;                 // 選擇的高階球技
  easy?: boolean;                          // 玩家開啟輕鬆模式（錦標賽不採用）
}
export interface ShotOutcome {
  grade: Grade; res: SimResult;
  end: SimResult['end']; final: V3;        // final：已處理水障礙拋球、OB 回原位後的正式球位
  penalty: number; strokesAdded: number; holed: boolean; distance: number; lie: Mat;
  skill: string | null; spinShot: string | null; spinR: number;
  bonus: BonusEvent[]; gpAdded: number; stats: MatchStats;   // stats：本桿之後的比賽統計（含 GP、能量、連續優異擊球）
}
/** 比賽中的權威狀態（擊球前） */
export interface ShotState { strokes: number; par: number; stats?: MatchStats | null; holeGp?: number; ability?: Stat5 | null; kind?: MatchKind }

export function clubFor(id: string, puttRange: number): ClubDef | null {
  const c = CLUBS.find(x => x.id === id);
  if (!c) return null;
  return c.type === 'putter' ? { ...c, maxDist: puttRange } : c;
}

/** 落水後的拋球點：沿球道往前找第一個陸地 */
export function dropPoint(hole: Hole, last: V3): V3 {
  let x = last[0], z = last[2];
  for (let i = 0; i < 80; i++) {
    const h = hole.height(x, z); const m = hole.material(x, z);
    if (h > 1.2 && m !== Mat.BEACH && m !== Mat.WATER) break;
    const pj = hole.project(x, z); const q = hole.pointAt(pj.s + 12, 0);
    const dx = q[0] - x, dz = q[1] - z, l = Math.hypot(dx, dz) || 1; x += dx / l * 1.5; z += dz / l * 1.5;
  }
  return [x, hole.height(x, z) + R, z];
}

const ARROWS = new Set(['U', 'D', 'L', 'R']);
/** 驗證輸入範圍（防止竄改的極端值） */
export function validateInput(inp: ShotInput): string | null {
  if (!inp || typeof inp !== 'object') return '缺少擊球資料';
  if (!CLUBS.some(c => c.id === inp.clubId)) return '球桿不存在';
  if (!Number.isFinite(inp.heading) || Math.abs(inp.heading) > 1e4) return '方向不合法';
  if (!Number.isFinite(inp.power) || inp.power < 0 || inp.power > 105) return '力量不合法';
  if (!Number.isFinite(inp.accPos) || inp.accPos < -5 || inp.accPos > 110) return '精準位置不合法';
  if (!PUTT_RANGES.includes(inp.puttRange)) return '推桿距離不合法';
  const sx = inp.spinX ?? 0, sy = inp.spinY ?? 0;
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || Math.hypot(sx, sy) > 1.0001) return '擊球點不合法';
  if (inp.cmd !== undefined && (!Array.isArray(inp.cmd) || inp.cmd.length > 4 || !inp.cmd.every(a => ARROWS.has(a)))) return '方向指令不合法';
  if (inp.skillId != null && !SKILLS.some(k => k.id === inp.skillId)) return '球技不存在';
  if (inp.easy !== undefined && typeof inp.easy !== 'boolean') return '輕鬆模式旗標不合法';
  return null;
}

/**
 * 由目前球位與玩家操作算出正式結果（含擊球點旋轉、地形、旋轉球／高階球技判定與技巧獎金）。
 * 線上對戰：伺服器只採用玩家的操作，球技成立與否、獎金金額都在這裡判定；道具不使用；輕鬆模式依比賽規則（自由對戰可用、錦標賽不可用）。
 */
export function resolveShot(hole: Hole, charId: string, pos: V3, inp: ShotInput, wind: { dir: number; speed: number }, st?: ShotState): ShotOutcome {
  const club = clubFor(inp.clubId, inp.puttRange)!;
  // 線上：角色能力使用開局時鎖定的能力快照（比賽中不可變更）；沒有快照時使用內定能力
  const ch = charWithStats(charById(charId), st?.ability);
  const putt = club.type === 'putter';
  const li = lieInfo(hole, pos, inp.heading, club);
  const lie = li.mat;
  const over = inp.power > BAR.overStart;
  const pt: SpinPoint = clampSpin({ x: inp.spinX ?? 0, y: inp.spinY ?? 0 });
  const spinR = putt ? 0 : spinStrength(pt);
  const stats = normStats(st?.stats, ONLINE_RULE.energyStart);
  const tal = { streak: stats.streak, toGreen: !putt && distToCup(hole, pos) <= club.maxDist * abilityMul(ch.stats).power * TALENT_RULE.senaReach };
  const zones = zonesFor(club, ch, li, over, false, spinR, tal);
  // 高階球技：指令完全正確、力量 80% 以上、能量足夠（線上以比賽內能量計算）
  let skill = null as (typeof SKILLS)[number] | null;
  const req = inp.skillId ? SKILLS.find(k => k.id === inp.skillId) || null : null;
  const cmd = Array.isArray(inp.cmd) ? inp.cmd : [];
  const rule = MATCH_RULES[st?.kind ?? 'free'];
  if (req && rule.skills && !putt && cmd.length === req.cmd.length && cmd.every((c, i) => c === req.cmd[i]) && inp.power >= 80 && stats.energy >= req.cost) skill = req;
  // 輕鬆模式（與本機規則相同）：球技在 GREAT 以內視為 PERFECT、旋轉球要求降為 GOOD；錦標賽一律不採用
  const easy = !!inp.easy && rule.easy;
  const off = inp.accPos - BAR.center;
  const accOffset = easy && skill && Math.abs(off) <= zones.great ? Math.sign(off) * Math.min(Math.abs(off), zones.perfect) : off;
  const plan = planShot({ pos, heading: inp.heading, club, ch, lie, power: inp.power, accOffset, zones, skill, windFeather: false, li, spin: pt, spinCmd: req ? undefined : cmd, easy, tal });
  const w: [number, number] = [Math.sin(wind.dir) * wind.speed, Math.cos(wind.dir) * wind.speed];
  const res = simulate({ pos: [...pos] as V3, vel: plan.vel, spin: plan.spin, wind: w, fx: plan.fx, terrain: hole });
  let final: V3 = [...res.final] as V3, penalty = 0;
  if (res.end === 'water') { penalty = 1; final = dropPoint(hole, res.lastLand); }
  else if (res.end === 'ob') { penalty = 1; final = [...pos] as V3; }
  const holed = res.end === 'cup';
  if (holed) final = [hole.cup.x, hole.cup.y, hole.cup.z];
  const strokes = st?.strokes ?? 0, par = st?.par ?? hole.d.par;
  const moved = Math.hypot(res.final[0] - pos[0], res.final[2] - pos[2]);
  const usedSkill = plan.skill?.id || null;
  const curve = !!plan.spinShot && (plan.spinShot.kind === 'curve' || plan.spinShot.kind === 'compound') || usedSkill === 'cycloneL' || usedSkill === 'cycloneR';
  const ctx = {
    shotNo: strokes + 1, par, isPutt: putt, startLie: lie, finalLie: res.end === 'rest' ? hole.material(final[0], final[2]) : null,
    startDist: distToCup(hole, pos), moved, grade: plan.grade, streakBefore: stats.streak, spinShot: plan.spinShot, skill: usedSkill,
    end: res.end, events: res.events, finalCupDist: distToCup(hole, res.final), strokesAfter: strokes + 1 + penalty,
    curveAround: curvedAround(hole, pos, res, curve, GP.curveAroundSide), holeGpBefore: st?.holeGp ?? stats.gp,
  };
  const b = evalShotBonus(ctx);
  let next = accumulate(stats, ctx, b);
  // 比賽內能量：每桿 +10（PERFECT +30），成立的高階球技扣除消耗
  next = { ...next, energy: Math.max(0, Math.min(300, stats.energy + (plan.grade === 'PERFECT' ? 30 : 10) - (plan.skill ? plan.skill.cost : 0))) };
  return {
    grade: plan.grade, res, end: res.end, final, penalty, strokesAdded: 1 + penalty, holed,
    distance: moved, lie: hole.material(final[0], final[2]),
    skill: usedSkill, spinShot: plan.spinShot?.id || null, spinR,
    bonus: b.events, gpAdded: b.gp, stats: next,
  };
}

/** 離洞距離（決定擊球順序：離洞較遠者先打） */
export const distToCup = (hole: Hole, p: V3) => Math.hypot(p[0] - hole.cup.x, p[2] - hole.cup.z);

/** 成績名稱 */
export function scoreName(strokes: number, par: number, holed: boolean) {
  if (!holed) return 'GIVE UP';
  const d = strokes - par;
  return strokes === 1 ? 'HOLE IN ONE' : d <= -3 ? 'ALBATROSS' : d === -2 ? 'EAGLE' : d === -1 ? 'BIRDIE' : d === 0 ? 'PAR' : d === 1 ? 'BOGEY' : d === 2 ? 'DOUBLE BOGEY' : d === 3 ? 'TRIPLE BOGEY' : `+${d}`;
}
