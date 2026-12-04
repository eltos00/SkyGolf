// 第八批：球技聚氣狀態機與線上事件測試（npm run test:charge）
import { readFileSync } from 'node:fs';
import { ChargeAnim, acceptChargeEvent, type ChargePhase } from '../src/game/charge';

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else { fail++; console.log('  ✗', m); } };
const IDS = ['sena', 'haneu', 'ruri', 'yukine', 'alice', 'shalin', 'shota', 'kain', 'futo', 'leon', 'leo', 'soma'];
const defOf = (id: string) => JSON.parse(readFileSync(`public/data/characters/${id}_charge.json`, 'utf8'));
const step = (a: ChargeAnim, ms: number, dt = 16) => { const fr: number[] = []; for (let t = 0; t < ms; t += dt) { a.update(dt); fr.push(a.frame); } return fr; };

console.log('A. 正向播放：1→8 格、0.8～1.0 秒、停在頂點、不循環、不自動擊球');
for (const id of IDS) {
  const a = new ChargeAnim(defOf(id)); const ph: ChargePhase[] = []; a.onPhase = p => ph.push(p);
  ok(a.start(), `${id}: start`);
  const fr = step(a, 1100);
  ok(fr.every((f, i) => i === 0 || f >= fr[i - 1]), `${id}: 影格單調遞增`);
  ok(new Set(fr).size === 8 && fr[fr.length - 1] === 7, `${id}: 播滿 8 格並停在第 8 格`);
  ok(a.phase === 'CHARGED_HOLD', `${id}: 進入保持 (${a.phase})`);
  ok(a.total >= 800 && a.total <= 1000, `${id}: 正向 ${a.total}ms`);
  const hold = step(a, 3000); ok(hold.every(f => f === 7) && a.phase === 'CHARGED_HOLD', `${id}: 保持 3 秒不循環、不自動揮桿`);
  ok(!a.update(16), `${id}: 保持時不更新影格`);
  ok(JSON.stringify(ph) === '["CHARGING","CHARGED_HOLD"]', `${id}: 狀態順序 ${ph}`);
}

console.log('B. 取消：從目前影格倒轉回待機（75%～85% 時間）、不跳格');
for (const id of IDS) {
  const d = defOf(id);
  // 保持中取消
  let a = new ChargeAnim(d); a.start(); step(a, 1100);
  ok(a.cancel(), `${id}: 保持中可取消`);
  let n = 0, prev = a.frame, mono = true; while (a.phase === 'CANCELLING' && n < 500) { a.update(10); n++; if (a.frame > prev) mono = false; prev = a.frame; }
  const rev = n * 10; ok(rev >= a.total * 0.75 - 10 && rev <= a.total * 0.85 + 10, `${id}: 倒轉 ${rev}ms／正向 ${a.total}ms`);
  ok(mono && a.phase === 'IDLE' && a.frame === 0, `${id}: 倒轉單調回到第 1 格並回待機`);
  // 聚氣一半取消：從當下影格開始倒轉（不先跳到第 8 格）
  a = new ChargeAnim(d); a.start(); step(a, a.total * 0.5); const f0 = a.frame; a.cancel(); a.update(1);
  ok(a.frame === f0 || a.frame === f0 - 1, `${id}: 中途取消從第 ${f0 + 1} 格倒轉（實際 ${a.frame + 1}）`);
}

console.log('C. 取消中再次啟動：從目前影格繼續正向；連點不重播；正反向不重疊');
{
  const a = new ChargeAnim(defOf('kain')); a.start(); step(a, 1100); a.cancel(); step(a, 300);
  const f = a.frame, t = a.t; ok(a.start(), '倒轉中可再次啟動');
  ok(a.phase === 'CHARGING' && a.t === t && a.frame === f, '從目前影格續播（不歸零、不跳格）');
  ok(!a.start() && !a.start(), '連點啟動不重播');
  a.update(16); ok(a.t > t, '續播為正向');
  const b = new ChargeAnim(defOf('kain')); b.start(); step(b, 200); const tb = b.t; b.start(); b.start();
  ok(b.t === tb && b.phase === 'CHARGING', '聚氣中連點不從頭播放');
  ok(!new ChargeAnim(defOf('kain')).cancel(), '待機時取消無作用');
}

console.log('D. 擊球接續：只在 commit 時進入下桿；commit 後不可取消；收桿回待機');
{
  const a = new ChargeAnim(defOf('sena')); const ph: string[] = []; a.onPhase = p => ph.push(p);
  a.start(); step(a, 1100);
  ok(a.commit(), '保持中可正式擊球'); ok(a.phase === 'DOWNSWING' && !a.showing, '接續下桿、聚氣圖不再顯示');
  ok(!a.cancel() && a.phase === 'DOWNSWING', '擊球確定後不可取消');
  ok(!a.start(), '擊球中不可重新聚氣');
  a.shotStage('IMPACT'); a.shotStage('FOLLOW_THROUGH'); a.shotStage('RECOVERY');
  a.shotStage('IMPACT'); ok(a.phase === 'RECOVERY', '階段只前進不倒退');
  a.shotStage('IDLE');
  ok(ph.join('>') === 'CHARGING>CHARGED_HOLD>DOWNSWING>IMPACT>FOLLOW_THROUGH>RECOVERY>IDLE', `完整順序 ${ph.join('>')}`);
  const c = new ChargeAnim(defOf('sena')); c.start(); step(c, 300); ok(c.commit() && c.phase === 'DOWNSWING', '聚氣未完成也可直接擊球（從頂點接續）');
  ok(!new ChargeAnim(defOf('sena')).commit(), '未聚氣不會進入接續流程（照常完整揮桿）');
  const r = new ChargeAnim(defOf('sena')); r.start(); step(r, 1100); r.reset();
  ok(r.phase === 'IDLE' && r.frame === 0 && !r.showing, '換洞／換角色／換回合：強制回待機，不殘留');
}

console.log('E. 線上事件：只接受目前回合、目前出手者、序號遞增');
{
  const base = { type: 'SKILL_CHARGE_START', uid: 'B', charId: 'kain', skillId: 'comet', turnId: 'T1', seq: 10, at: 0 };
  const ctx = { turnId: 'T1', turnUser: 'B', lastSeq: 5 };
  ok(acceptChargeEvent(base, ctx), '正常事件接受');
  ok(!acceptChargeEvent({ ...base, turnId: 'T0' }, ctx), '過期回合拒絕');
  ok(!acceptChargeEvent({ ...base, uid: 'C' }, ctx), '非出手者拒絕');
  ok(!acceptChargeEvent({ ...base, seq: 5 }, ctx) && !acceptChargeEvent({ ...base, seq: 3 }, ctx), '重複／亂序拒絕');
  ok(!acceptChargeEvent({ ...base, type: 'HACK' }, ctx) && !acceptChargeEvent(null, ctx) && !acceptChargeEvent({ ...base, seq: 'x' }, ctx), '格式錯誤拒絕');
  ok(!acceptChargeEvent(base, { ...ctx, turnId: null }), '比賽未進行拒絕');
  ok(acceptChargeEvent({ type: 'SKILL_CHARGE_SYNC_REQ', uid: 'A', seq: 1 }, ctx), '重連同步請求接受');
  // 模擬：START → CANCEL → START（序號遞增）；收到舊的 CANCEL 不影響
  let last = -1, want = false;
  const apply = (e: any) => { if (!acceptChargeEvent(e, { turnId: 'T1', turnUser: 'B', lastSeq: last })) return; last = e.seq; want = e.type === 'SKILL_CHARGE_START' ? true : e.type === 'SKILL_CHARGE_CANCEL' ? false : want; };
  apply({ ...base, seq: 1 }); apply({ ...base, type: 'SKILL_CHARGE_CANCEL', seq: 2 }); apply({ ...base, seq: 3 }); apply({ ...base, type: 'SKILL_CHARGE_CANCEL', seq: 2 });
  ok(want, '亂序到達的舊取消事件被忽略');
  // 事件只有狀態改變時才送出：一次完整聚氣→保持 5 秒→擊球 = 2 個事件
  const a = new ChargeAnim(defOf('futo')); let sent = 0; a.onPhase = p => { if (p === 'CHARGING' || p === 'CANCELLING' || p === 'DOWNSWING') sent++; };
  a.start(); step(a, 6000); a.commit();
  ok(sent === 2, `保持期間不連續送封包（共 ${sent} 個事件）`);
}

console.log(`\n聚氣測試：${pass} 通過，${fail} 失敗`);
process.exit(fail ? 1 : 0);
