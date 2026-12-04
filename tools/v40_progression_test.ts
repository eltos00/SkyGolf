// V4.0 角色 Lv.99／帳號 Lv.1000 雙成長系統短測（前四組；第五組伺服器交易見 tools/net_db_test.ts）
// 用法：npx tsx tools/v40_progression_test.ts
import { Hole } from '../src/game/course';
import bihai from '../supabase/functions/_shared/game/course_bihai.ts';
import { resolveShot, type ShotInput } from '../src/game/rules';
import { R, type V3 } from '../src/game/physics';
import { zonesFor, lieInfo, BAR } from '../src/game/shot';
import { CLUBS, CHARACTERS, charById, charWithStats } from '../src/data/gameData';
const M = (a: number[]) => abilityMul({ power: a[0], control: a[1], accuracy: a[2], spin: a[3], curve: a[4] });
import {
  PROG, CHAR_BASE, TALENTS, baseOf, charNeed, acctNeed, newCharProg, addCharExp, addAcctExp, applyAlloc, validateCharProg,
  sanitizeCharProg, effStats, abilityMul, setAlloc, autoFill, acctTier, charTier, titleForLevel, RANK_ART, computeMatchExp, applyMatchExp, practiceShotExp, onlineReward, tournamentMul, type Stat5,
} from '../src/data/progression';
import { normalizeSave, defaultSave } from '../src/save';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const ev = (id: string, cat: string, key: string) => ({ id, cat, key, gp: 0, label: '' } as any);

console.log('第一組：內定能力、配點規則、上限');
ok(Object.keys(CHAR_BASE).length === 12 && CHARACTERS.every(c => CHAR_BASE[c.id]), '十二名角色都有內定能力');
ok(Object.values(CHAR_BASE).every(s => s.reduce((a, v) => a + v, 0) === PROG.baseTotal), '每名角色 Lv.1 內定能力總和 = 22');
ok(CHARACTERS.every(c => TALENTS[c.id]?.name), '每名角色都有被動天賦（Lv.1 生效）');
ok(PROG.baseTotal + (PROG.charMaxLevel - 1) === PROG.budget, 'Lv.99：22 內定 + 98 自由點數 = 120');
let p = newCharProg();
let r = addCharExp(p, 10_000_000);
ok(r.prog.level === 99 && r.prog.unspent === 98 && r.prog.exp === 0, 'Lv.1 → Lv.99 一次跨級：取得 98 點，Lv.99 經驗歸零');
ok(addCharExp(r.prog, 5000).gained === 0, 'Lv.99 不再獲得角色經驗');
const add: Stat5 = [26, 0, 0, 0, 0];   // 晴羽力量 4 + 26 = 30
const a1 = applyAlloc('haneu', r.prog, add);
ok(!!a1 && effStats('haneu', a1!)[0] === 30 && a1!.unspent === 72, '單項可配到 30，未分配點數保留');
ok(applyAlloc('haneu', a1!, [1, 0, 0, 0, 0]) === null, '單項超過 30 被拒絕');
ok(applyAlloc('haneu', newCharProg(), [1, 0, 0, 0, 0]) === null, '沒有未分配點數時不能加點');
ok(applyAlloc('haneu', a1!, [-1, 0, 0, 0, 0] as Stat5) === null, '不能以負數降低能力（內定能力不可降低）');
const re = setAlloc('haneu', a1!, [10, 0, 0, 0, 0]);
ok(!!re && re.unspent === 88 && effStats('haneu', re!)[0] === 14, '重新配點：收回自由點數回到未分配（不低於內定能力）');
ok(setAlloc('haneu', a1!, [27, 0, 0, 0, 0]) === null && setAlloc('haneu', newCharProg(), [1, 0, 0, 0, 0]) === null, '重新配點仍受單項 30、等級−1 限制');
const af = autoFill('leo', [0, 0, 0, 0, 0], 98);
ok(af.reduce((a, v) => a + v, 0) === 98 && baseOf('leo').every((b, i) => b + af[i] <= 30) && af[0] >= af[2], '自動分配：用完點數、不超過 30、依角色特色優先');
ok(RANK_ART.length === 11 && acctTier(1) === 0 && acctTier(1000) === 10 && titleForLevel(1000) === '飛天之王' && charTier(99) === 10 && charTier(9) === 0, '帳號 11 階徽章與稱號、角色等級徽章');
const forged = { ...newCharProg(), level: 5, alloc: [10, 0, 0, 0, 0] as Stat5, unspent: 0 };
ok(!!validateCharProg('haneu', forged), '偽造：自由配點 > 等級−1 判定不合法');
const fixed = sanitizeCharProg('haneu', forged);
ok(fixed.alloc.reduce((a, v) => a + v, 0) + fixed.unspent <= fixed.level - 1, '偽造資料修正後不超過可用點數');
{ const sx = sanitizeCharProg('leo', { ...newCharProg(), level: 99, alloc: [20, 27, 28, 26, 27] as Stat5, unspent: 0 }); ok(effStats('leo', sx).reduce((a, v) => a + v, 0) <= PROG.budget, '偽造超額配點經修正後總能力不超過 120'); }

console.log('第二組：經驗曲線與帳號等級');
ok(charNeed(1) === 300 && charNeed(2) === 363 && charNeed(98) > charNeed(50), '角色升級經驗 round(300+60(L−1)+3(L−1)²)');
{ let s = 0; for (let L = 1; L < 10; L++) s += charNeed(L); ok(s / 150 >= 30, `鍛煉感：Lv.10 需約 ${Math.round(s / 150)} 洞（線上每洞 150）`); }
{ const one = applyMatchExp(defaultSave() as any, computeMatchExp({ mode: 'online', outcome: 'win', holes: [{ completed: true, shots: [{ charId: 'ruri', events: [ev('h', 'score', 'HOLE IN ONE'), ev('p', 'perfect', 'PERFECT')] }] }] }));
  ok(one.chars.ruri.to <= 2, `前期一洞再好（一桿進洞＋勝利）也最多升 1 級（Lv.1 → ${one.chars.ruri.to}）`); }
ok(acctNeed(1) === 200 && acctNeed(1000) === Math.round(200 + 12 * 999 + 0.02 * 999 ** 2), '帳號升級經驗 round(200+12(L−1)+0.02(L−1)²)');
const ac = addAcctExp(1, 0, 10_000_000_000);
ok(ac.level === 1000 && ac.exp === 0, '帳號最高 Lv.1000');
ok(M(baseOf('leo')).power === M(effStats('leo', { ...newCharProg(), level: 1 })).power && abilityMul.length === 1, '帳號等級不參與能力倍率（只由角色能力計算）');
const d = defaultSave();
ok(d.lastMode?.kind === 'practice', '第一次登入：快速開始預設練習場');
const old = normalizeSave({ v: 2, level: 37, exp: 99999, coins: 4321, items: { acc: 5 }, charId: 'ruri' });
ok(old.level === 37 && old.coins === 4321 && old.items.acc === 5 && old.legacyV3?.level === 37 && old.progVer === 1, '舊存檔遷移：保留帳號等級、金幣、道具並備份舊等級');
ok(Object.keys(old.chars).length === 12 && old.chars.ruri.level === 1 && old.exp < acctNeed(37), '遷移後十二名角色 Lv.1、經驗不超過門檻');
ok(normalizeSave(old).legacyV3?.at === old.legacyV3?.at, '遷移只執行一次');

console.log('第三組：角色獨立成長、出戰比例分配、帳號不重複');
const me = computeMatchExp({ mode: 'online', holes: [{ completed: true, shots: [
  { charId: 'haneu', events: [ev('e1', 'perfect', 'PERFECT')] }, { charId: 'haneu', events: [] }, { charId: 'leo', events: [ev('e2', 'score', 'BIRDIE'), ev('e1', 'perfect', 'PERFECT')] },
] }] });
ok(Math.round(me.perChar.haneu.base) === 67 && Math.round(me.perChar.leo.base) === 33, '基礎經驗依擊球參與比例分配（2:1）');
ok(me.perChar.haneu.skill === 3 && me.perChar.leo.skill === 20, '技巧經驗給完成技巧的角色；同一事件 ID 不重複');
ok(me.account === me.perChar.haneu.total + me.perChar.leo.total, '帳號經驗 = 本場總經驗（不因角色數量重複）');
const solo = computeMatchExp({ mode: 'solo', holes: [{ completed: true, shots: [{ charId: 'sena', events: [] }] }] });
const cpu = computeMatchExp({ mode: 'cpu', holes: [{ completed: true, shots: [{ charId: 'sena', events: [] }] }] });
ok(solo.base === 70 && cpu.base === 80 && computeMatchExp({ mode: 'tournament', holes: [{ completed: true, shots: [{ charId: 'sena', events: [] }] }] }).base === 120, '模式倍率：單人 70%、電腦 80%、大會 120%');
ok(computeMatchExp({ mode: 'solo', holes: [{ completed: false, shots: [{ charId: 'sena', events: [] }] }] }).base === 0, '未有效完成的球洞沒有基礎經驗');
const win = onlineReward({ outcome: 'win', winner: 'u1', summary: {}, uid: 'u1', charId: 'kain', holed: true, result: 'PAR', gp: 0, shots: [{ bonus: [ev('s1', 'score', 'PAR')] }] });
const lose = onlineReward({ outcome: 'win', winner: 'u2', summary: {}, uid: 'u1', charId: 'kain', holed: true, result: 'PAR', gp: 0, shots: [{ bonus: [ev('s1', 'score', 'PAR')] }] });
ok(win.exp!.account === Math.round(110 * 1.2) && lose.exp!.account === 110, '線上：勝利 ×1.2、敗北 ×1.0（套用於基礎＋技巧）');
ok(onlineReward({ outcome: 'win', winner: 'u2', summary: { reason: 'aborted' }, uid: 'u1', charId: 'kain', holed: false, result: null, gp: 0, shots: [] }).exp === null, '中止的比賽不發放經驗');
ok(tournamentMul(1, 30) === 2 && tournamentMul(3, 30) === 1.5 && tournamentMul(5, 100) === 1.35 && tournamentMul(80, 100) === 1, '大會名次倍率（只取最高一項）');
const sv: any = defaultSave();
const g = applyMatchExp(sv, me, { haneu: 1, leo: 1 }, ['haneu', 'leo']);
ok(sv.chars.haneu.exp > 0 && sv.chars.sena.exp === 0 && sv.chars.haneu.holes === 1 && sv.chars.leo.matches === 1, '經驗只寫入出戰角色，其他角色不受影響');
ok(g.account.gained === me.account && sv.exp === me.account, '帳號經驗只加一次');
ok(practiceShotExp('PERFECT', 100, false) === 3 && practiceShotExp('NICE', 100, false) === 1 && practiceShotExp('PERFECT', 5, false) === 0 && practiceShotExp('PERFECT', 100, true) === 0, '練習場：每桿 1～3 EXP，無效／重複操作為 0');

console.log('第四組：能力與天賦實際影響擊球');
const hole = new Hole(bihai.holes[0]);
const tee: V3 = [hole.d.tee[0], hole.height(hole.d.tee[0], hole.d.tee[1]) + R, hole.d.tee[1]];
const W0 = { dir: 0, speed: 0 };
const heading = Math.atan2(hole.cup.x - tee[0], hole.cup.z - tee[2]);
const shot = (id: string, ab: Stat5 | undefined, o: Partial<ShotInput> = {}) =>
  resolveShot(hole, id, tee, { clubId: '1W', heading, power: 95, accPos: BAR.center, puttRange: 30, ...o }, W0, ab ? { ability: ab } as any : undefined);
const carry = (s: ReturnType<typeof shot>) => s.res.carry;
const lo = shot('soma', [1, 7, 7, 4, 2]), hi = shot('soma', [30, 7, 7, 4, 2]);
ok(carry(hi) > carry(lo) * 1.08, `力量 1 → 30：距離增加（${carry(lo).toFixed(0)} → ${carry(hi).toFixed(0)} m）`);
const club = CLUBS.find(c => c.id === '1W')!, li = lieInfo(hole, tee, heading, club);
const zA = zonesFor(club, charWithStats(charById('soma'), [2, 7, 2, 4, 2]), li, false, false);
const zB = zonesFor(club, charWithStats(charById('soma'), [2, 7, 30, 4, 2]), li, false, false);
ok(zB.perfect > zA.perfect * 1.3, '精準 2 → 30：PERFECT 精準區擴大');
ok(M([4, 30, 6, 4, 3]).bar < M([4, 5, 6, 4, 3]).bar, '控制越高，力量條速度越慢');
ok(M([4, 5, 6, 30, 3]).spin > M([4, 5, 6, 2, 3]).spin && M([4, 5, 6, 4, 30]).curve > 1.3, '旋轉、彎球能力提高旋轉與彎曲效果');
const sideOf = (s: ReturnType<typeof shot>) => Math.abs((s.res.final[0] - tee[0]) * Math.cos(heading) - (s.res.final[2] - tee[2]) * Math.sin(heading));
const cLo = shot('alice', [3, 3, 3, 5, 1], { clubId: '7I', spinX: 0.87, spinY: 0.5 }), cHi = shot('alice', [3, 3, 3, 5, 30], { clubId: '7I', spinX: 0.87, spinY: 0.5 });
ok(sideOf(cHi) > sideOf(cLo), '彎球 1 → 30：側旋偏移量增加');
const leoLo = shot('leo', baseOf('leo'), { power: 100 }), leoT = shot('haneu', baseOf('leo'), { power: 100 });
ok(carry(leoLo) > carry(leoT), '雷歐天賦「烈焰重擊」：木桿滿力量 PERFECT 距離較同能力他人更遠');
ok(shot('haneu', undefined).res.final.every(Number.isFinite), '未提供能力快照時使用 Lv.1 內定能力（線上訪客安全預設）');

console.log(`\n結果：${pass} 通過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
