// ⚠ 自動產生：請修改 src/game/rules.ts，再執行 npm run sync:shared
// 擊球規則（純函式，無 Babylon／DOM 依賴）
// 前端單機與伺服器（Supabase Edge Function sg-shot）共用同一份程式：
//   scripts/sync-shared.mjs 會把本檔與 course／physics／shot／gameData 複製到 supabase/functions/_shared/game/
// 線上對戰時以伺服器計算的結果為準，客戶端只播放伺服器回傳的軌跡取樣點。
import { Hole, Mat } from './course.ts';
import { R, simulate, type SimResult, type V3 } from './physics.ts';
import { BAR, planShot, zonesFor, type Grade } from './shot.ts';
import { CLUBS, charById, type ClubDef } from './gameData.ts';

export const PUTT_RANGES = [5, 10, 20, 30];
/** 放棄門檻：超過標準桿 +6 自動放棄 */
export const giveUpAt = (par: number) => par + 6;

/** 線上擊球指令：只送玩家的操作，所有結果由伺服器計算 */
export interface ShotInput { clubId: string; heading: number; power: number; accPos: number; puttRange: number }
export interface ShotOutcome {
  grade: Grade; res: SimResult;
  end: SimResult['end']; final: V3;        // final：已處理水障礙拋球、OB 回原位後的正式球位
  penalty: number; strokesAdded: number; holed: boolean; distance: number; lie: Mat;
}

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

/** 驗證輸入範圍（防止竄改的極端值） */
export function validateInput(inp: ShotInput): string | null {
  if (!inp || typeof inp !== 'object') return '缺少擊球資料';
  if (!CLUBS.some(c => c.id === inp.clubId)) return '球桿不存在';
  if (!Number.isFinite(inp.heading) || Math.abs(inp.heading) > 1e4) return '方向不合法';
  if (!Number.isFinite(inp.power) || inp.power < 0 || inp.power > 105) return '力量不合法';
  if (!Number.isFinite(inp.accPos) || inp.accPos < -5 || inp.accPos > 110) return '精準位置不合法';
  if (!PUTT_RANGES.includes(inp.puttRange)) return '推桿距離不合法';
  return null;
}

/** 由目前球位與玩家操作算出正式結果（不使用球技與道具：線上對戰第一階段停用，以確保公平） */
export function resolveShot(hole: Hole, charId: string, pos: V3, inp: ShotInput, wind: { dir: number; speed: number }): ShotOutcome {
  const club = clubFor(inp.clubId, inp.puttRange)!;
  const ch = charById(charId);
  const lie = hole.material(pos[0], pos[2]);
  const over = inp.power > BAR.overStart;
  const zones = zonesFor(club, ch, lie, over, false);
  const plan = planShot({ pos, heading: inp.heading, club, ch, lie, power: inp.power, accOffset: inp.accPos - BAR.center, zones, skill: null, windFeather: false });
  const w: [number, number] = [Math.sin(wind.dir) * wind.speed, Math.cos(wind.dir) * wind.speed];
  const res = simulate({ pos: [...pos] as V3, vel: plan.vel, spin: plan.spin, wind: w, fx: plan.fx, terrain: hole });
  let final: V3 = [...res.final] as V3, penalty = 0;
  if (res.end === 'water') { penalty = 1; final = dropPoint(hole, res.lastLand); }
  else if (res.end === 'ob') { penalty = 1; final = [...pos] as V3; }
  const holed = res.end === 'cup';
  if (holed) final = [hole.cup.x, hole.cup.y, hole.cup.z];
  return {
    grade: plan.grade, res, end: res.end, final, penalty, strokesAdded: 1 + penalty, holed,
    distance: Math.hypot(res.final[0] - pos[0], res.final[2] - pos[2]), lie: hole.material(final[0], final[2]),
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
