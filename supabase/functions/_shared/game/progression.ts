// ⚠ 自動產生：請修改 src/data/progression.ts，再執行 npm run sync:shared
// 角色 Lv.99 與帳號 Lv.1000 雙成長系統（V4.0）：所有成長數值集中於此，前端與伺服器共用
// - 角色能力：力量、控制、精準、旋轉、彎球；每項上限 30，Lv.1 內定 22 點，每升 1 級 +1 自由點數，滿級總預算 120
// - 帳號等級只用於稱號、資歷、成就，不影響任何擊球能力
// 調整數值後：npm run sync:shared → 重新部署 sg-shot、sg-room、sg-save
import type { BonusEvent } from './bonus.ts';

export type Stat5 = [number, number, number, number, number];   // 力量、控制、精準、旋轉、彎球
export const STAT_KEYS = ['power', 'control', 'accuracy', 'spin', 'curve'] as const;
export type StatKey = typeof STAT_KEYS[number];
export const STAT_ZH = ['力量', '控制', '精準', '旋轉', '彎球'];
export const STAT_EN = ['Power', 'Control', 'Accuracy', 'Spin', 'Curve'];

export const PROG = {
  charMaxLevel: 99, acctMaxLevel: 1000,
  statCap: 30, budget: 120, baseTotal: 22,
  ref: 15,                                        // 標準參考能力值
  mul: { power: 0.005, control: 0.01, accuracy: 0.015, spin: 0.025, curve: 0.025 },
  greatPad: 1.5,                                  // GREAT 區相對 PERFECT 區的額外寬度（原本由控制決定，改為固定）
};

/** 十二名角色 Lv.1 內定能力（力量、控制、精準、旋轉、彎球；總和 22） */
export const CHAR_BASE: Record<string, Stat5> = {
  haneu: [4, 5, 6, 4, 3],
  sena: [3, 6, 8, 3, 2],
  ruri: [8, 4, 4, 3, 3],
  yukine: [2, 5, 5, 8, 2],
  alice: [3, 3, 3, 5, 8],
  shalin: [4, 3, 3, 6, 6],
  shota: [6, 4, 3, 7, 2],
  kain: [4, 8, 5, 2, 3],
  soma: [2, 7, 7, 4, 2],
  leo: [10, 3, 2, 4, 3],
  leon: [5, 5, 4, 5, 3],
  futo: [4, 3, 4, 2, 9],
};
export const baseOf = (id: string): Stat5 => [...(CHAR_BASE[id] || CHAR_BASE.haneu)] as Stat5;

// ---------- 角色專屬被動天賦（Lv.1 起生效；與主動球技分開） ----------
export interface TalentDef { name: string; desc: string; value: number }
export const TALENTS: Record<string, TalentDef> = {
  haneu: { name: '陽光節奏', desc: '連續優異擊球後，下一桿精準區增加 5%', value: 0.05 },
  sena: { name: '星光瞄準', desc: '攻向果嶺時，非推桿方向失誤降低 8%', value: 0.08 },
  ruri: { name: '疾風加速', desc: '木桿優異擊球時，初始球速增加 3%', value: 0.03 },
  yukine: { name: '冰晶凝止', desc: '成功後旋球的後旋效果增加 12%', value: 0.12 },
  alice: { name: '魔力共鳴', desc: '高階球技的最低旋轉強度要求降低 10 個百分點', value: 0.1 },
  shalin: { name: '海風舞步', desc: '成功複合旋轉球的效果增加 10%', value: 0.1 },
  shota: { name: '熱血衝鋒', desc: '成功前旋球的有效滾動距離增加 10%', value: 0.1 },
  kain: { name: '冷靜判斷', desc: '長草區造成的精準區縮減降低 20%', value: 0.2 },
  soma: { name: '明鏡止水', desc: '推桿時力量條速度降低 8%', value: 0.08 },
  leo: { name: '烈焰重擊', desc: '木桿滿力量且優異擊球時，擊球距離增加 4%', value: 0.04 },
  leon: { name: '逆境反擊', desc: '沙坑與深草區的力量損失降低 20%', value: 0.2 },
  futo: { name: '御風之翼', desc: '側風造成的飛行偏移降低 12%', value: 0.12 },
};
export const TALENT_RULE = {
  haneuStreak: 2,            // 陽光節奏：連續 2 次以上優異擊球（不含推桿）後生效
  senaReach: 1.15,           // 星光瞄準：離洞距離在球桿最大距離 ×1.15 內視為「攻向果嶺」
  leoPower: 98,              // 烈焰重擊：力量 98% 以上視為滿力量
};

// ---------- 能力倍率（以 15 點為標準） ----------
export interface AbilityMul { power: number; bar: number; acc: number; spin: number; curve: number }
export function abilityMul(s: { power: number; control: number; accuracy: number; spin: number; curve: number }): AbilityMul {
  const r = PROG.ref, m = PROG.mul;
  return {
    power: 1 + (s.power - r) * m.power,          // 擊球距離
    bar: 1 - (s.control - r) * m.control,        // 力量條速度（越小越慢、越好控制）
    acc: 1 + (s.accuracy - r) * m.accuracy,      // 精準區寬度
    spin: 1 + (s.spin - r) * m.spin,             // 旋轉效果（球桿後旋、擊球點前／後旋）
    curve: 1 + (s.curve - r) * m.curve,          // 曲球效果（擊球點側旋、旋風月刃）
  };
}
export const toStatObj = (s: Stat5) => ({ power: s[0], control: s[1], accuracy: s[2], spin: s[3], curve: s[4] });

// ---------- 經驗曲線 ----------
/**
 * 角色 Lv.L → L+1 所需經驗：round(a + b(L−1) + c(L−1)²)
 * 「鍛煉感」調整（V4.0.1）：Lv.2 約 2～3 洞、Lv.10 約 35～60 洞、Lv.30 約 375～625 洞、Lv.99 約 8,000～14,000 洞
 * （以線上每洞約 150 EXP、單人約 90 EXP 估算）；一洞的技巧經驗再多也無法在前期連跳多級
 */
export const CHAR_CURVE = { a: 300, b: 60, c: 3 };
export const charNeed = (L: number) => Math.round(CHAR_CURVE.a + CHAR_CURVE.b * (L - 1) + CHAR_CURVE.c * (L - 1) ** 2);
/** 帳號 Lv.L → L+1 所需經驗 */
export const acctNeed = (L: number) => Math.round(200 + 12 * (L - 1) + 0.02 * (L - 1) ** 2);

// ---------- 存檔資料 ----------
export interface CharProg {
  level: number; exp: number;
  alloc: Stat5;                 // 自由配點（不含內定能力）
  unspent: number;              // 未分配點數（永久保存）
  holes: number; matches: number;
  ach: string[];
}
export interface AcctProg { title: string; ach: string[] }
export const newCharProg = (): CharProg => ({ level: 1, exp: 0, alloc: [0, 0, 0, 0, 0], unspent: 0, holes: 0, matches: 0, ach: [] });

const int = (v: any, lo: number, hi: number, d = lo) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

/** 角色資料驗證：自由點數合計 ≤ 等級−1、每項 ≤ 30、總能力 ≤ 120 */
export function validateCharProg(id: string, p: any): string | null {
  if (!p || typeof p !== 'object') return '缺少角色資料';
  const L = p.level;
  if (!Number.isInteger(L) || L < 1 || L > PROG.charMaxLevel) return '等級不合法';
  if (!Number.isInteger(p.exp) || p.exp < 0 || (L < PROG.charMaxLevel ? p.exp >= charNeed(L) : p.exp !== 0)) return '經驗值不合法';
  if (!Array.isArray(p.alloc) || p.alloc.length !== 5 || !p.alloc.every((v: any) => Number.isInteger(v) && v >= 0)) return '配點格式不合法';
  if (!Number.isInteger(p.unspent) || p.unspent < 0) return '未分配點數不合法';
  const base = baseOf(id);
  if (base.some((b, i) => b + p.alloc[i] > PROG.statCap)) return '單項能力超過 30';
  const used = p.alloc.reduce((a: number, v: number) => a + v, 0);
  if (used + p.unspent !== L - 1) return '配點總數與等級不符';
  if (PROG.baseTotal + used > PROG.budget) return '總能力超過 120';
  return null;
}
/** 修正任何來源（舊版、雲端、竄改）的角色資料：無法通過驗證時保留等級，重新計算點數（不降低內定能力） */
export function sanitizeCharProg(id: string, p: any): CharProg {
  const d = newCharProg();
  if (!p || typeof p !== 'object') return d;
  const L = int(p.level, 1, PROG.charMaxLevel, 1);
  const out: CharProg = {
    level: L, exp: L >= PROG.charMaxLevel ? 0 : int(p.exp, 0, charNeed(L) - 1, 0),
    alloc: (Array.isArray(p.alloc) ? p.alloc : [0, 0, 0, 0, 0]).slice(0, 5).map((v: any) => int(v, 0, PROG.statCap, 0)) as Stat5,
    unspent: int(p.unspent, 0, PROG.charMaxLevel, 0),
    holes: int(p.holes, 0, 1e7, 0), matches: int(p.matches, 0, 1e7, 0),
    ach: Array.isArray(p.ach) ? p.ach.filter((x: any) => typeof x === 'string').slice(0, 100) : [],
  };
  while (out.alloc.length < 5) out.alloc.push(0);
  const base = baseOf(id);
  out.alloc = out.alloc.map((v, i) => Math.min(v, PROG.statCap - base[i])) as Stat5;
  let used = out.alloc.reduce((a, v) => a + v, 0);
  if (used > L - 1) { out.alloc = [0, 0, 0, 0, 0]; used = 0; }          // 配點超過等級：全部退回為未分配點數
  out.unspent = L - 1 - used;
  return out;
}
/** 角色目前能力（內定＋配點） */
export function effStats(id: string, p?: CharProg | null): Stat5 {
  const b = baseOf(id);
  if (!p) return b;
  return b.map((v, i) => Math.min(PROG.statCap, v + (p.alloc[i] || 0))) as Stat5;
}
/** 由存檔讀取角色能力（伺服器以雲端存檔鎖定線上比賽能力快照時也使用） */
export function abilityFromSave(data: any, id: string): Stat5 {
  const raw = data && typeof data === 'object' && data.chars && typeof data.chars === 'object' ? data.chars[id] : null;
  if (!raw || validateCharProg(id, raw)) return baseOf(id);
  return effStats(id, raw);
}

/** 電腦球手：依難度設定等級，自由點數依內定比例自動分配 */
export const CPU_LEVEL: Record<string, number> = { easy: 5, normal: 25, hard: 55 };
export function autoAlloc(id: string, level: number): Stat5 {
  const b = baseOf(id), a: Stat5 = [0, 0, 0, 0, 0];
  let pts = Math.min(level, PROG.charMaxLevel) - 1;
  while (pts > 0) {
    let best = -1, score = -1;
    for (let i = 0; i < 5; i++) { if (b[i] + a[i] >= PROG.statCap) continue; const s = b[i] / (1 + a[i] * 0.35); if (s > score) { score = s; best = i; } }
    if (best < 0) break;
    a[best]++; pts--;
  }
  return b.map((v, i) => v + a[i]) as Stat5;
}

// ---------- 升級 ----------
export interface LevelUp { from: number; to: number; points: number }
/** 角色取得經驗：支援一次跨越多級、保留剩餘經驗；每升一級 +1 自由點數；Lv.99 不再取得升級經驗 */
export function addCharExp(p: CharProg, exp: number): { prog: CharProg; up: LevelUp | null; gained: number } {
  const n: CharProg = { ...p, alloc: [...p.alloc] as Stat5, ach: [...p.ach] };
  if (n.level >= PROG.charMaxLevel || exp <= 0) return { prog: n, up: null, gained: 0 };
  const from = n.level;
  n.exp += Math.floor(exp);
  while (n.level < PROG.charMaxLevel && n.exp >= charNeed(n.level)) { n.exp -= charNeed(n.level); n.level++; n.unspent++; }
  if (n.level >= PROG.charMaxLevel) n.exp = 0;
  return { prog: n, up: n.level > from ? { from, to: n.level, points: n.level - from } : null, gained: Math.floor(exp) };
}
/** 帳號取得經驗（Lv.1000 上限） */
export function addAcctExp(level: number, exp: number, add: number): { level: number; exp: number; up: LevelUp | null } {
  let L = level, e = exp + Math.max(0, Math.floor(add));
  const from = L;
  if (L >= PROG.acctMaxLevel) return { level: L, exp: 0, up: null };
  while (L < PROG.acctMaxLevel && e >= acctNeed(L)) { e -= acctNeed(L); L++; }
  if (L >= PROG.acctMaxLevel) e = 0;
  return { level: L, exp: e, up: L > from ? { from, to: L, points: 0 } : null };
}
/** 配點：只能增加、單項 ≤ 30、使用未分配點數；回傳 null 表示不合法 */
/**
 * 重新配點（能力培養畫面確認時使用）：可收回已分配的自由點數（不可低於內定能力），
 * 新配點總數 ≤ 等級−1、單項 ≤ 30；未分配點數＝等級−1−新配點總數
 */
export function setAlloc(id: string, p: CharProg, alloc: Stat5): CharProg | null {
  if (!Array.isArray(alloc) || alloc.length !== 5 || alloc.some(v => !Number.isInteger(v) || v < 0)) return null;
  const used = alloc.reduce((a, v) => a + v, 0);
  const n: CharProg = { ...p, alloc: [...alloc] as Stat5, unspent: p.level - 1 - used, ach: [...p.ach] };
  return n.unspent < 0 || validateCharProg(id, n) ? null : n;
}
/** 自動分配：把剩餘點數依角色特色（內定能力高者優先、逐點遞減）分配，不超過 30；回傳新的配點 */
export function autoFill(id: string, alloc: Stat5, points: number): Stat5 {
  const b = baseOf(id), a = [...alloc] as Stat5;
  while (points > 0) {
    let best = -1, score = -1;
    for (let i = 0; i < 5; i++) { if (b[i] + a[i] >= PROG.statCap) continue; const s = b[i] / (1 + a[i] * 0.35); if (s > score) { score = s; best = i; } }
    if (best < 0) break;
    a[best]++; points--;
  }
  return a;
}
export function applyAlloc(id: string, p: CharProg, add: Stat5): CharProg | null {
  if (add.some(v => !Number.isInteger(v) || v < 0)) return null;
  const used = add.reduce((a, v) => a + v, 0);
  if (used > p.unspent) return null;
  const n: CharProg = { ...p, alloc: p.alloc.map((v, i) => v + add[i]) as Stat5, unspent: p.unspent - used };
  return validateCharProg(id, n) ? null : n;
}

// ---------- 帳號稱號（非能力類獎勵） ----------
/** 帳號稱號與徽章（art/ui/rank/rank_00～10，共 11 階） */
export const ACCT_TITLES: [number, string][] = [[1, '新手球手'], [10, '見習球手'], [30, '晴空球手'], [60, '蒼穹球手'], [100, '飛天高手'], [200, '天空名人'], [300, '雲端大師'], [450, '天穹傳說'], [600, '星海至尊'], [800, '銀河神球'], [1000, '飛天之王']];
export const acctTier = (L: number) => { let t = 0; ACCT_TITLES.forEach(([lv], i) => { if (L >= lv) t = i; }); return t; };
export const titleForLevel = (L: number) => ACCT_TITLES[acctTier(L)][1];
/** 角色等級徽章：每 10 級一階（Lv.1～9 第 0 階 … Lv.90～98 第 9 階，Lv.99 第 10 階） */
export const charTier = (L: number) => L >= PROG.charMaxLevel ? 10 : Math.min(9, Math.floor(L / 10));
export const RANK_ART = ['art/ui/rank/rank_00.webp', 'art/ui/rank/rank_01.webp', 'art/ui/rank/rank_02.webp', 'art/ui/rank/rank_03.webp', 'art/ui/rank/rank_04.webp', 'art/ui/rank/rank_05.webp', 'art/ui/rank/rank_06.webp', 'art/ui/rank/rank_07.webp', 'art/ui/rank/rank_08.webp', 'art/ui/rank/rank_09.webp', 'art/ui/rank/rank_10.webp'];
export const rankArt = (tier: number) => RANK_ART[Math.max(0, Math.min(10, tier))];

// ---------- 經驗來源 ----------
export type ExpMode = 'solo' | 'cpu' | 'online' | 'tournament' | 'training';
export const EXP = {
  baseHole: 100,                                                    // 每有效完成一洞的基礎經驗
  mode: { solo: 0.7, cpu: 0.8, online: 1.0, tournament: 1.2, training: 0.1 } as Record<ExpMode, number>,
  skill: { perfect: 3, spin: 5, special: 10 },
  score: { PAR: 10, BIRDIE: 20, EAGLE: 50, ALBATROSS: 100, 'HOLE IN ONE': 200 } as Record<string, number>,
  lucky: { putt: 30, chip: 50 } as Record<string, number>,
  outcome: { win: 1.2, lose: 1.0, draw: 1.1 } as Record<string, number>,
  /** 大會名次（只取最高一項）：名次或前百分比，依實際參賽人數換算 */
  tournament: { ranks: [[1, 2.0], [2, 1.75], [3, 1.5]] as [number, number][], tops: [[0.1, 1.35], [0.25, 1.2], [0.5, 1.1]] as [number, number][], other: 1.0 },
  /** 練習場（沒有完整球洞）：每個有效擊球 1～3 EXP，限制無效重複操作 */
  practice: { normal: 1, great: 2, perfect: 3, minMove: 15, repeatMs: 4000, dailyCap: 150 },
};
/** 大會名次倍率：名次（1 起算）與實際參賽人數；小型大會依人數換算百分比區間 */
export function tournamentMul(rank: number, field: number): number {
  const T = EXP.tournament; let m = T.other;
  for (const [r, v] of T.ranks) if (rank === r && field >= r) m = Math.max(m, v);
  const pct = rank / Math.max(1, field);
  for (const [p, v] of T.tops) if (pct <= p) m = Math.max(m, v);
  return m;
}

export interface ExpEvent { id: string; key: string; exp: number; charId: string }
/** 由技巧獎金事件換算技巧經驗（GP 與 EXP 分開計算；同類成績只取最高，事件 ID 沿用 GP 事件以防重複） */
export function skillExpEvents(charId: string, events: BonusEvent[]): ExpEvent[] {
  const out: ExpEvent[] = [];
  for (const e of events) {
    let x = 0;
    if (e.cat === 'perfect') x = EXP.skill.perfect;
    else if (e.cat === 'spin') x = EXP.skill.spin;
    else if (e.cat === 'special') x = EXP.skill.special;
    else if (e.cat === 'score') x = EXP.score[e.key] || 0;
    else if (e.cat === 'lucky') x = EXP.lucky[e.key] || 0;
    if (x > 0) out.push({ id: 'x:' + e.id, key: e.cat + ':' + e.key, exp: x, charId });
  }
  return out;
}

export interface ShotRecord { charId: string; events: BonusEvent[] }
export interface MatchExpInput {
  mode: ExpMode;
  holes: { completed: boolean; shots: ShotRecord[] }[];     // 每洞實際出戰角色的擊球
  outcome?: 'win' | 'lose' | 'draw';                      // 真人雙人對戰勝負
  rank?: number; field?: number;                          // 大會名次與參賽人數
}
export interface MatchExp {
  base: number; skill: number; mult: number; total: number;
  perChar: Record<string, { base: number; skill: number; total: number }>;
  account: number; events: ExpEvent[]; multLabel: string;
}
/**
 * 一場比賽的經驗：基礎（每完成一洞 100 × 模式倍率，依擊球參與比例分給角色）＋技巧經驗（給完成技巧的角色），
 * 再乘以名次倍率（勝負或大會名次，只取最高一項）。帳號經驗＝本場總額，不因角色數量重複增加。
 */
export function computeMatchExp(m: MatchExpInput): MatchExp {
  const per: Record<string, { base: number; skill: number; total: number }> = {};
  const slot = (id: string) => per[id] ??= { base: 0, skill: 0, total: 0 };
  const events: ExpEvent[] = []; const seen = new Set<string>();
  let base = 0, skill = 0;
  for (const h of m.holes) {
    const n = h.shots.length;
    if (h.completed && n > 0) {
      const b = EXP.baseHole * (EXP.mode[m.mode] ?? 1);
      base += b;
      const cnt: Record<string, number> = {};
      for (const s of h.shots) cnt[s.charId] = (cnt[s.charId] || 0) + 1;
      for (const [id, c] of Object.entries(cnt)) slot(id).base += b * c / n;
    }
    for (const s of h.shots) for (const e of skillExpEvents(s.charId, s.events)) {
      if (seen.has(e.id)) continue; seen.add(e.id);
      events.push(e); skill += e.exp; slot(e.charId).skill += e.exp;
    }
  }
  let mult = 1, multLabel = '';
  if (m.mode === 'tournament' && m.rank) { mult = tournamentMul(m.rank, m.field || m.rank); multLabel = `大會第 ${m.rank} 名 ×${mult}`; }
  else if (m.outcome && m.mode === 'online') { mult = EXP.outcome[m.outcome] ?? 1; multLabel = `${{ win: '勝利', lose: '敗北', draw: '平手' }[m.outcome]} ×${mult}`; }
  let total = 0;
  for (const v of Object.values(per)) { v.total = Math.round((v.base + v.skill) * mult); v.base = Math.round(v.base); total += v.total; }
  return { base: Math.round(base), skill, mult, total, perChar: per, account: total, events, multLabel };
}

/** 練習場單桿經驗（1～3）；無效擊球（移動距離過短、與上一桿操作幾乎相同且間隔太短）為 0 */
export function practiceShotExp(grade: string, moved: number, sameAsLast: boolean): number {
  const P = EXP.practice;
  if (moved < P.minMove || sameAsLast) return 0;
  return grade === 'PERFECT' ? P.perfect : grade === 'GREAT' ? P.great : P.normal;
}

// ---------- 套用到存檔 ----------
export interface GrantResult {
  account: { from: number; to: number; exp: number; gained: number };
  chars: Record<string, { from: number; to: number; gained: number; points: number }>;
}
/** 把一場的經驗寫入存檔物件（就地修改 data.chars、data.level、data.exp），回傳升級資訊 */
export function applyMatchExp(data: any, me: MatchExp, holesPlayed: Record<string, number> = {}, matchCountFor: string[] = []): GrantResult {
  data.chars = data.chars && typeof data.chars === 'object' ? data.chars : {};
  const res: GrantResult = { account: { from: data.level || 1, to: data.level || 1, exp: 0, gained: me.account }, chars: {} };
  for (const [id, v] of Object.entries(me.perChar)) {
    if (!CHAR_BASE[id]) continue;
    const cur = sanitizeCharProg(id, data.chars[id]);
    const r = addCharExp(cur, v.total);
    r.prog.holes += holesPlayed[id] || 0;
    if (matchCountFor.includes(id)) r.prog.matches++;
    data.chars[id] = r.prog;
    res.chars[id] = { from: cur.level, to: r.prog.level, gained: r.gained, points: r.up?.points || 0 };
  }
  const a = addAcctExp(data.level || 1, data.exp || 0, me.account);
  data.level = a.level; data.exp = a.exp;
  data.account = { title: titleForLevel(a.level), ach: Array.isArray(data.account?.ach) ? data.account.ach : [] };
  res.account.to = a.level; res.account.exp = a.exp;
  return res;
}

/** 修正存檔中的全部角色資料（雲端推送時由伺服器呼叫；未知角色移除） */
export function sanitizeAllChars(chars: any): Record<string, CharProg> {
  const out: Record<string, CharProg> = {};
  if (!chars || typeof chars !== 'object') return out;
  for (const id of Object.keys(CHAR_BASE)) if (chars[id]) out[id] = sanitizeCharProg(id, chars[id]);
  return out;
}

/** 線上比賽獎勵（伺服器計算）：勝負金幣＋GP 轉換、角色經驗、帳號經驗。中止或自己棄權的比賽不發放 */
export function onlineReward(p: { outcome: string; winner: string | null; summary: any; uid: string; charId: string; holed: boolean; result: string | null; gp: number; shots: { bonus: BonusEvent[] }[] }) {
  const aborted = p.summary?.reason === 'aborted' || p.result === 'FORFEIT';
  const outcome: 'win' | 'lose' | 'draw' = p.outcome === 'draw' ? 'draw' : p.winner === p.uid ? 'win' : 'lose';
  if (aborted) return { coins: 0, exp: null as MatchExp | null, outcome };
  const coins = (outcome === 'win' ? 300 : outcome === 'draw' ? 60 : 0) + Math.min(300, Math.floor(Math.max(0, p.gp) / 10));
  const exp = computeMatchExp({ mode: 'online', outcome, holes: [{ completed: !!p.holed, shots: p.shots.map(s => ({ charId: p.charId, events: Array.isArray(s.bonus) ? s.bonus : [] })) }] });
  return { coins, exp, outcome };
}
export const LEVELUP_ART = 'art/ui/levelup.webp';
