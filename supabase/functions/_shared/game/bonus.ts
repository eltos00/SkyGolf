// ⚠ 自動產生：請修改 src/game/bonus.ts，再執行 npm run sync:shared
// 技巧獎金 GP（純函式，前端與伺服器 sg-shot 共用）
// 每一桿依「擊球當下」的權威資料判定：起始距離取擊球前球位，不使用球體累積移動路徑。
// 每個事件 id ＝ s{桿數}:{類別}；同一桿同類別只會有一筆（同類取最高），重送或重播不會重複。
import { Mat } from './course.ts';
import type { SimEvent, SimResult, TerrainLike, V3 } from './physics.ts';
import type { Grade } from './shot.ts';
import { GP, type SpinShotDef } from './balance.ts';
import { YD } from './gameData.ts';

export interface BonusEvent { id: string; cat: string; key: string; gp: number; en: string; zh: string }
export interface MatchStats {
  gp: number; perfects: number; specials: number; spinShots: number; streak: number; energy: number;
  longestDrive: number; longestHoled: number; longestPutt: number;   // 公尺
  birdies: number; eagles: number; hio: number;
  byCat: Record<string, number>;
}
export const newStats = (energy = 0): MatchStats => ({
  gp: 0, perfects: 0, specials: 0, spinShots: 0, streak: 0, energy,
  longestDrive: 0, longestHoled: 0, longestPutt: 0, birdies: 0, eagles: 0, hio: 0, byCat: {},
});
/** 伺服器資料或舊版存檔補齊欄位 */
export function normStats(s: any, energy = 0): MatchStats {
  const d = newStats(energy);
  if (!s || typeof s !== 'object') return d;
  for (const k of Object.keys(d) as (keyof MatchStats)[]) if (k !== 'byCat' && Number.isFinite(s[k])) (d as any)[k] = s[k];
  if (s.byCat && typeof s.byCat === 'object') for (const [k, v] of Object.entries(s.byCat)) if (Number.isFinite(v)) d.byCat[k] = v as number;
  return d;
}

export interface BonusCtx {
  shotNo: number;            // 本洞第幾桿（擊球前已記桿數＋1，含先前罰桿）
  par: number;
  isPutt: boolean;
  startLie: Mat; finalLie: Mat | null;
  startDist: number;         // 擊球前球位到球洞的水平距離（m）
  moved: number;             // 本桿移動的水平距離（m）
  grade: Grade;
  streakBefore: number;
  spinShot: SpinShotDef | null;
  skill: string | null;      // 成立的高階球技 id
  end: SimResult['end'];
  events: SimEvent[];
  finalCupDist: number;      // 停止位置到球洞距離（m）
  strokesAfter: number;      // 本桿結束後的桿數（含罰桿）
  curveAround: boolean;
  holeGpBefore: number;      // 本洞已取得的 GP（單洞上限用）
}

const SCORE_KEY = (strokes: number, par: number) => {
  const d = strokes - par;
  return strokes === 1 ? 'HOLE IN ONE' : d <= -3 ? 'ALBATROSS' : d === -2 ? 'EAGLE' : d === -1 ? 'BIRDIE' : d === 0 ? 'PAR' : '';
};
const SCORE_ZH: Record<string, string> = { 'HOLE IN ONE': '一桿進洞', ALBATROSS: '信天翁', EAGLE: '老鷹球', BIRDIE: '小鳥球', PAR: '平標準桿' };
const SPIN_ZH: Record<string, string> = { top: '強力前旋球', back: '強力後旋球', curve: '曲球', compound: '複合旋轉球' };

/** 長距離進洞獎金（待確認獎金的上限也用這個值，擊球開始時即決定） */
export function luckyValue(isPutt: boolean, startDist: number): { kind: 'putt' | 'chip'; gp: number } | null {
  if (isPutt) {
    if (startDist < GP.longPutt.minM) return null;
    return { kind: 'putt', gp: Math.min(GP.longPutt.cap, Math.round(GP.longPutt.base + (startDist - GP.longPutt.minM) * GP.longPutt.perM)) };
  }
  const yd = startDist * YD;
  if (yd < GP.chipIn.minYd) return null;
  return { kind: 'chip', gp: Math.min(GP.chipIn.cap, Math.round(GP.chipIn.base + yd * GP.chipIn.perYd)) };
}

export function evalShotBonus(c: BonusCtx): { events: BonusEvent[]; gp: number; streakAfter: number } {
  const ev: BonusEvent[] = [];
  const add = (cat: string, key: string, gp: number, en: string, zh: string) => { if (gp > 0) ev.push({ id: `s${c.shotNo}:${cat}`, cat, key, gp, en, zh }); };
  const holed = c.end === 'cup';
  const rest = c.end === 'rest';
  // 優異擊球與連續優異擊球（同類只取最高）
  let streak = c.streakBefore;
  const countPerfect = !c.isPutt || GP.perfectCountsPutt;
  if (countPerfect) {
    if (c.grade === 'PERFECT') {
      streak++;
      if (streak === 5) add('perfect', 'streak5', GP.streak5, 'PERFECT x5', '連續 5 次優異擊球');
      else if (streak === 3) add('perfect', 'streak3', GP.streak3, 'PERFECT x3', '連續 3 次優異擊球');
      else add('perfect', 'perfect', GP.perfect, 'PERFECT SHOT', '優異擊球');
    } else streak = 0;
  }
  if (c.spinShot) add('spin', c.spinShot.kind, GP.spin[c.spinShot.kind], c.spinShot.en, SPIN_ZH[c.spinShot.kind]);
  if (c.skill) add('special', c.skill, GP.special, 'SPECIAL SHOT', '特殊球技');
  // 開球距離
  const tee = c.shotNo === 1 && c.startLie === Mat.TEE && !c.isPutt;
  if (tee && rest) {
    const yd = c.moved * YD;
    if (yd >= 300) add('drive', 'drive300', GP.drive300, 'MONSTER DRIVE', '300 碼以上開球');
    else if (yd >= 250) add('drive', 'drive250', GP.drive250, 'LONG DRIVE', '250 碼以上開球');
  }
  // 落點（同類取最高）
  if (rest && !c.isPutt) {
    if (c.startDist * YD >= GP.nearPinStart && c.finalCupDist <= GP.nearPinDist) add('landing', 'nearPin', GP.nearPin, 'PIN POINT', '長距離擊球落在球洞 1m 內');
    else if (c.startLie !== Mat.GREEN && c.finalLie === Mat.GREEN) add('landing', 'green', GP.green, 'ON THE GREEN', '精準攻上果嶺');
    else if (tee && c.par >= 4 && c.finalLie === Mat.FAIRWAY) add('landing', 'fairway', GP.fairway, 'FAIRWAY KEEP', '精準落在球道');
  }
  if (c.events.some(e => e.type === 'pin')) add('pin', 'pin', GP.pin, 'PIN HIT', '碰旗桿');
  if (c.curveAround && (rest || holed)) add('around', 'around', GP.curveAround, 'CURVE AROUND', '曲球繞過障礙');
  if (holed) {
    const lk = luckyValue(c.isPutt, c.startDist);
    if (lk) add('lucky', lk.kind, lk.gp, lk.kind === 'putt' ? 'LONG PUTT BONUS' : 'CHIP IN BONUS', lk.kind === 'putt' ? '長距離推桿進洞' : '遠距離直接進洞');
    if (c.startLie === Mat.BUNKER) add('bunker', 'bunker', GP.bunkerIn, 'BUNKER IN', '沙坑直接進洞');
    const sk = SCORE_KEY(c.strokesAfter, c.par);
    if (sk) add('score', sk, GP.score[sk], sk, SCORE_ZH[sk]);
  }
  const raw = ev.reduce((a, e) => a + e.gp, 0);
  const gp = Math.max(0, Math.min(raw, GP.shotCap, GP.holeCap - c.holeGpBefore));
  return { events: ev, gp, streakAfter: streak };
}

/** 本桿結果累計到比賽統計（回傳新物件，不修改原物件） */
export function accumulate(s: MatchStats, c: BonusCtx, b: { events: BonusEvent[]; gp: number; streakAfter: number }): MatchStats {
  const n: MatchStats = { ...s, byCat: { ...s.byCat } };
  n.gp += b.gp; n.streak = b.streakAfter;
  for (const e of b.events) n.byCat[e.cat] = (n.byCat[e.cat] || 0) + e.gp;
  if (c.grade === 'PERFECT' && !c.isPutt) n.perfects++;
  if (c.skill) n.specials++;
  if (c.spinShot) n.spinShots++;
  if (c.shotNo === 1 && c.startLie === Mat.TEE && !c.isPutt && c.end === 'rest') n.longestDrive = Math.max(n.longestDrive, c.moved);
  if (c.end === 'cup') {
    n.longestHoled = Math.max(n.longestHoled, c.startDist);
    if (c.isPutt) n.longestPutt = Math.max(n.longestPutt, c.startDist);
    const d = c.strokesAfter - c.par;
    if (c.strokesAfter === 1) n.hio++; else if (d <= -2) n.eagles++; else if (d === -1) n.birdies++;
  }
  return n;
}

/** 曲球繞過障礙：起點到停止點的直線被樹木或岩石擋住，實際球路偏離直線並且沒有撞到障礙 */
export function curvedAround(T: TerrainLike, start: V3, res: SimResult, isCurve: boolean, minSide: number): boolean {
  if (!isCurve || res.events.some(e => e.type === 'tree')) return false;
  const ex = res.final[0] - start[0], ez = res.final[2] - start[2];
  const L = Math.hypot(ex, ez); if (L < 20) return false;
  const ux = ex / L, uz = ez / L;
  const blocked = (x: number, z: number, r: number) => {
    const t = ((x - start[0]) * ux + (z - start[2]) * uz) / L;
    if (t < 0.08 || t > 0.92) return false;
    const d = Math.abs((x - start[0]) * uz - (z - start[2]) * ux);
    return d < r;
  };
  const obstacle = (T.trees || []).some(t => blocked(t.x + t.tx * 0.5, t.z + t.tz * 0.5, Math.max(t.canopyR, t.trunkR + 0.5))) || (T.rocks || []).some(r => blocked(r.x, r.z, r.r + 0.3));
  if (!obstacle) return false;
  let maxSide = 0;
  const s = res.samples;
  for (let i = 0; i < s.length; i += 9) maxSide = Math.max(maxSide, Math.abs((s[i] - start[0]) * uz - (s[i + 2] - start[2]) * ux));
  return maxSide >= minSide;
}

/** 勝負：先比總桿數（未完成者視為 99＋桿數、棄權最後），再比技巧獎金；完全相同才平手 */
export function compareSides(a: { strokes: number; holed: boolean; gp: number; forfeit?: boolean }, b: { strokes: number; holed: boolean; gp: number; forfeit?: boolean }): number {
  const sc = (s: typeof a) => s.forfeit ? 100000 : s.holed ? s.strokes : 99 + s.strokes;
  if (sc(a) !== sc(b)) return sc(a) - sc(b);       // 負值：a 較佳
  return b.gp - a.gp;
}
