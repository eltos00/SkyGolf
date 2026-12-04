// V3.9 進階擊球短測（前四組；第五組雙人對戰見 tools/net_db_test.ts 與實機）
// 使用與伺服器相同的 rules.resolveShot，不做長時間測試。
// 用法：npx tsx tools/v39_shot_test.ts
import { Hole, Mat, MAT_NAME } from '../src/game/course';
import bihai from '../supabase/functions/_shared/game/course_bihai.ts';
import { resolveShot, validateInput, type ShotInput } from '../src/game/rules';
import { R, type V3 } from '../src/game/physics';
import { spinStrength, spinSector, matchSpinShot, lieInfo, zonesFor, BAR } from '../src/game/shot';
import { evalShotBonus, luckyValue, compareSides, newStats } from '../src/game/bonus';
import { CLUBS, charById, YD } from '../src/data/gameData';
import { GP } from '../src/data/balance';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const hole = new Hole(bihai.holes[0]);
const tee: V3 = [hole.d.tee[0], hole.height(hole.d.tee[0], hole.d.tee[1]) + R, hole.d.tee[1]];
const W0 = { dir: 0, speed: 0 };
const toCup = (p: V3) => Math.atan2(hole.cup.x - p[0], hole.cup.z - p[2]);
const shot = (pos: V3, o: Partial<ShotInput>, st?: any) => resolveShot(hole, 'haneu', pos, { clubId: '1W', heading: toCup(pos), power: 90, accPos: BAR.center, puttRange: 30, ...o }, W0, st);
const side = (pos: V3, heading: number, p: V3) => (p[0] - pos[0]) * Math.cos(heading) - (p[2] - pos[2]) * Math.sin(heading);   // 右為正
const along = (pos: V3, heading: number, p: V3) => (p[0] - pos[0]) * Math.sin(heading) + (p[2] - pos[2]) * Math.cos(heading);

console.log('第一組：六方向擊球點與中心普通擊球');
ok(spinStrength({ x: 0.08, y: 0.05 }) === 0 && spinSector({ x: 0.08, y: 0.05 }) === null, '中心死區：輕微偏移視為普通擊球');
ok(Math.abs(spinStrength({ x: 0, y: 1 }) - 1) < 1e-9 && spinStrength({ x: 0, y: 0.56 }) > 0.49, '強度由半徑決定（外圍 100%）');
const dirs: [string, number, number][] = [['前旋', 0, 1], ['右前旋', 0.87, 0.5], ['右後旋', 0.87, -0.5], ['後旋', 0, -1], ['左後旋', -0.87, -0.5], ['左前旋', -0.87, 0.5]];
const h0 = toCup(tee);
const center = shot(tee, { clubId: '7I' });
const res: Record<string, ReturnType<typeof shot>> = {};
for (const [n, x, y] of dirs) res[n] = shot(tee, { clubId: '7I', spinX: x, spinY: y });
const fmt = (o: ReturnType<typeof shot>) => `前進 ${along(tee, h0, o.res.final).toFixed(1)}m 側向 ${side(tee, h0, o.res.final).toFixed(1)}m 滾動 ${(o.res.total - o.res.carry).toFixed(1)}m`;
console.log(`    中心：${fmt(center)}`);
for (const [n] of dirs) console.log(`    ${n}：${fmt(res[n])}`);
ok(res['前旋'].res.total - res['前旋'].res.carry > center.res.total - center.res.carry, '前旋：落地後滾動增加');
ok(res['後旋'].res.total - res['後旋'].res.carry < center.res.total - center.res.carry, '後旋：落地後滾動減少');
ok(side(tee, h0, res['右前旋'].res.final) > 3 && side(tee, h0, res['右後旋'].res.final) > 3, '右側擊球點：球路向右彎');
ok(side(tee, h0, res['左前旋'].res.final) < -3 && side(tee, h0, res['左後旋'].res.final) < -3, '左側擊球點：球路向左彎');
const z0 = zonesFor(CLUBS[0], charById('haneu'), lieInfo(hole, tee, h0, CLUBS[0]), false, false, 0);
const z1 = zonesFor(CLUBS[0], charById('haneu'), lieInfo(hole, tee, h0, CLUBS[0]), false, false, 1);
ok(z1.perfect < z0.perfect && z1.great < z0.great, `越靠外圍精準區越小（PERFECT ±${z0.perfect.toFixed(2)} → ±${z1.perfect.toFixed(2)}）`);
ok(validateInput({ clubId: '1W', heading: 0, power: 50, accPos: 10, puttRange: 30, spinX: 1, spinY: 1 }) !== null, '伺服器拒絕單位圓外的擊球點');

console.log('第二組：方向指令（正確／錯誤）與實際球路');
ok(matchSpinShot(['D', 'D'], { x: 0, y: -0.9 })?.id === 'backPow', '下方擊球點＋↓↓ → 強力後旋球');
ok(matchSpinShot(['U', 'U'], { x: 0, y: -0.9 }) === null, '擊球點與指令不符 → 不成立');
ok(matchSpinShot(['D', 'D'], { x: 0, y: -0.4 }) === null, '強度未達 50% → 不成立');
ok(matchSpinShot(['R', 'D'], { x: 0.85, y: -0.5 })?.id === 'backR' && matchSpinShot(['L', 'U'], { x: -0.85, y: 0.5 })?.id === 'topL', '斜向擊球點＋對應指令 → 複合旋轉球');
const back = shot(tee, { clubId: '7I', spinY: -1 });
const backOk = shot(tee, { clubId: '7I', spinY: -1, cmd: ['D', 'D'] });
const backNg = shot(tee, { clubId: '7I', spinY: -1, cmd: ['D', 'U'] });
ok(backOk.spinShot === 'backPow' && backOk.bonus.some(e => e.cat === 'spin' && e.gp === GP.spin.back), '正確指令：強力後旋球成立並取得 15 GP');
ok(backOk.res.total - backOk.res.carry < back.res.total - back.res.carry, `強力後旋實際減少滾動（${(back.res.total - back.res.carry).toFixed(1)}m → ${(backOk.res.total - backOk.res.carry).toFixed(1)}m）`);
ok(backNg.spinShot === null && JSON.stringify(backNg.res.final) === JSON.stringify(back.res.final), '錯誤指令：取消特殊強化，仍完成普通（擊球點）擊球');
const curveL = shot(tee, { clubId: '1W', spinX: -1, cmd: ['L', 'L'] }), plainL = shot(tee, { clubId: '1W', spinX: -1 });
ok(curveL.spinShot === 'curveL' && side(tee, h0, curveL.res.final) < side(tee, h0, plainL.res.final) - 3, `左旋曲球比普通左側擊球更彎（${side(tee, h0, plainL.res.final).toFixed(1)}m → ${side(tee, h0, curveL.res.final).toFixed(1)}m）`);
const comp = shot(tee, { clubId: '7I', spinX: 0.87, spinY: -0.5, cmd: ['R', 'D'] });
ok(comp.spinShot === 'backR' && comp.bonus.some(e => e.cat === 'spin' && e.gp === GP.spin.compound), '右後旋曲球：複合旋轉球 30 GP');
const putt = shot(tee, { clubId: 'PT', puttRange: 10, spinY: -1, cmd: ['D', 'D'] });
ok(putt.spinShot === null && putt.spinR === 0, '推桿不使用擊球點與旋轉球');
const bad = shot(tee, { clubId: '7I', spinY: -1, cmd: ['D', 'D'], accPos: BAR.center + 9 });
ok(bad.grade !== 'PERFECT' && bad.grade !== 'GREAT' && bad.spinShot === null, `精準度未達 GREAT（${bad.grade}）→ 旋轉球不成立`);

console.log('第三組：相同擊球參數在不同地形');
// 在球場中找出各地形的實際球位（固定網格，可重現）
const find = (m: Mat): V3 | null => {
  for (let s = 40; s < hole.L - 40; s += 3) for (let o = -40; o <= 40; o += 2) {
    const q = hole.pointAt(s, o); if (hole.material(q[0], q[1]) !== m) continue;
    const n = hole.normal(q[0], q[1]); if (n[1] < 0.985) continue;
    return [q[0], hole.height(q[0], q[1]) + R, q[1]];
  }
  return null;
};
const spots: [string, V3 | null][] = [['發球台', tee], ['球道', find(Mat.FAIRWAY)], ['長草區', find(Mat.ROUGH)], ['沙坑', find(Mat.BUNKER)]];
const dist: Record<string, number> = {};
for (const [n, p] of spots) {
  if (!p) { ok(false, `找不到${n}球位`); continue; }
  const o = shot(p, { clubId: '7I', power: 90 }), li = lieInfo(hole, p, toCup(p), CLUBS.find(c => c.id === '7I')!);
  dist[n] = o.res.carry;
  console.log(`    ${n.padEnd(4, '　')}（${MAT_NAME[li.mat]}）有效力量 ${(li.powerF * 100).toFixed(1)}%・埋入 ${(li.embed * 100).toFixed(0)}%・精準區 ×${li.accF.toFixed(2)}・旋轉效率 ×${li.spinF.toFixed(2)}・飛行 ${o.res.carry.toFixed(1)}m`);
}
ok(dist['發球台'] > dist['長草區'] && dist['球道'] > dist['長草區'], '長草區距離低於發球台與球道');
ok(dist['長草區'] > dist['沙坑'] || dist['沙坑'] < dist['發球台'] * 0.9, '沙坑使用 7I 懲罰明顯');
const bk = find(Mat.BUNKER)!;
const bSW = lieInfo(hole, bk, 0, CLUBS.find(c => c.id === 'SW')!), b1W = lieInfo(hole, bk, 0, CLUBS[0]);
ok(bSW.powerF > b1W.powerF && bSW.accF > b1W.accF, `沙坑：SW 懲罰較低（有效力量 ${(bSW.powerF * 100).toFixed(0)}% vs 1W ${(b1W.powerF * 100).toFixed(0)}%）`);
const rf = find(Mat.ROUGH)!;
const r1 = lieInfo(hole, rf, 0, CLUBS[0]), rP = lieInfo(hole, rf, 0, CLUBS.find(c => c.id === 'PW')!);
ok(r1.powerF < rP.powerF, `長草區：木桿懲罰較高（1W ${(r1.powerF * 100).toFixed(0)}% vs PW ${(rP.powerF * 100).toFixed(0)}%）`);
const a1 = shot(rf, { clubId: '7I' }), a2 = shot(rf, { clubId: '7I' });
ok(JSON.stringify(a1.res.final) === JSON.stringify(a2.res.final) && a1.lie === a2.lie, '相同球位、球桿與參數 → 結果完全相同（可重現，無隨機）');

console.log('第四組：遠距離推桿、遠距離進洞、獎金入帳與破裂取消');
const lp = luckyValue(true, 20);
ok(lp?.gp === GP.longPutt.base + 5 * GP.longPutt.perM, `20m 推桿進洞：50＋5×15＝${lp?.gp} GP`);
ok(luckyValue(true, 14.9) === null, '15m 以下推桿不計長距離獎金');
const lc = luckyValue(false, 100 / YD);
ok(lc?.gp === 100 + 100 * 3, `100 碼直接進洞：100＋100×3＝${lc?.gp} GP`);
const base = { par: 4, startLie: Mat.GREEN, finalLie: null, moved: 20, grade: 'GREAT' as const, streakBefore: 0, spinShot: null, skill: null, events: [], finalCupDist: 0, curveAround: false, holeGpBefore: 0 };
const holed = evalShotBonus({ ...base, shotNo: 3, isPutt: true, startDist: 20, end: 'cup', strokesAfter: 3 });
ok(holed.events.some(e => e.cat === 'lucky' && e.gp === 125) && holed.events.some(e => e.cat === 'score' && e.key === 'BIRDIE'), `推桿進洞：長距離推桿 125 GP＋小鳥球 100 GP（合計 ${holed.gp}）`);
ok(!holed.events.some(e => e.key === 'chip'), '長距離推桿與遠距離進洞不重複計算');
const miss = evalShotBonus({ ...base, shotNo: 3, isPutt: true, startDist: 20, end: 'rest', strokesAfter: 3, finalCupDist: 0.4 });
ok(!miss.events.some(e => e.cat === 'lucky') && miss.gp === 0, '未進洞：待確認獎金取消，不入帳（先前已取得的 GP 不受影響）');
const water = evalShotBonus({ ...base, shotNo: 2, isPutt: false, startLie: Mat.FAIRWAY, startDist: 120, end: 'water', strokesAfter: 3 });
ok(!water.events.some(e => e.cat === 'lucky' || e.cat === 'landing'), '落水：本次待確認獎金取消');
const hio = evalShotBonus({ ...base, shotNo: 1, par: 3, isPutt: false, startLie: Mat.TEE, startDist: 150, end: 'cup', strokesAfter: 1, grade: 'PERFECT' });
ok(hio.events.some(e => e.key === 'HOLE IN ONE' && e.gp === 1500) && hio.events.some(e => e.cat === 'lucky'), `一桿進洞：1500 GP 成績獎金＋遠距離進洞獎金（合計 ${hio.gp}）`);
const bunk = evalShotBonus({ ...base, shotNo: 3, isPutt: false, startLie: Mat.BUNKER, startDist: 25, end: 'cup', strokesAfter: 3 });
ok(bunk.events.some(e => e.cat === 'bunker' && e.gp === 150), '沙坑直接進洞 150 GP');
// 連續優異擊球：同類只取最高
let st = 0; const got: number[] = [];
for (let i = 1; i <= 5; i++) { const b = evalShotBonus({ ...base, shotNo: i, isPutt: false, startLie: Mat.FAIRWAY, startDist: 300, end: 'rest', strokesAfter: i, grade: 'PERFECT', streakBefore: st, finalCupDist: 200 }); st = b.streakAfter; got.push(b.events.filter(e => e.cat === 'perfect').reduce((a, e) => a + e.gp, 0)); }
ok(got.join(',') === '10,10,30,10,80', `連續優異擊球：同類只取最高（${got.join(' / ')} GP）`);
const once = evalShotBonus({ ...base, shotNo: 7, isPutt: false, startLie: Mat.FAIRWAY, startDist: 300, end: 'rest', strokesAfter: 7, events: [{ t: 1, type: 'pin', p: [0, 0, 0] }, { t: 1.1, type: 'pin', p: [0, 0, 0] }] as any, finalCupDist: 3 });
ok(once.events.filter(e => e.cat === 'pin').length === 1 && new Set(once.events.map(e => e.id)).size === once.events.length, '重複碰撞旗桿只計一次，事件 ID 唯一');
ok(compareSides({ strokes: 31, holed: true, gp: 100 }, { strokes: 32, holed: true, gp: 5000 }) < 0 && compareSides({ strokes: 4, holed: true, gp: 2850 }, { strokes: 4, holed: true, gp: 1920 }) < 0 && compareSides({ strokes: 4, holed: true, gp: 800 }, { strokes: 4, holed: true, gp: 800 }) === 0, '勝負：先比桿數，同桿比 GP，完全相同才平手');
void newStats;

console.log(`\n結果：${pass} 通過、${fail} 失敗`);
process.exit(fail ? 1 : 0);
