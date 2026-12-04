// 第八批：瀏覽器實機流程探測（聚氣、保持、取消倒轉、續播、正式擊球接續、能量、換角色殘留、效能）
// 用法：npx vite preview --port 4173 & node tools/v41_charge_probe.mjs [charId...]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['kain', 'sena'];
fs.mkdirSync('/tmp/sgt/charge', { recursive: true });
const b = await puppeteer.launch({ protocolTimeout: 600000, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(); await p.setViewport({ width: 915, height: 412, deviceScaleFactor: 1 });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });


const R = {};
// 每個遊戲畫格取樣一次（無頭瀏覽器以軟體繪圖，實際時間很慢，所以依「狀態」等待而不是依時間）
const sample = (until, maxMs = 60000) => p.evaluate(async (until, maxMs) => {
  const out = []; const t0 = performance.now(); const A = __round.actor; const c = A.charge;
  const done = new Function('c', 'A', 'return ' + until);
  await new Promise(res => { const f = () => { out.push([Math.round(c.anim.t), c.anim.phase, c.anim.frame, A.animName, A.idx]); if (done(c, A) || performance.now() - t0 > maxMs) res(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  return out;
}, until, maxMs);
const shot = async (name) => { await p.screenshot({ path: `/tmp/sgt/charge/${name}.png`, clip: { x: 150, y: 20, width: 620, height: 380 } }); };
const boot = async () => { await p.goto('http://localhost:4173/?play', { waitUntil: 'domcontentloaded' }); for (let i = 0; i < 200; i++) { if (await p.evaluate(() => window.__round?.state === 'aim')) break; await sleep(500); } };
for (const id of ids) {
  await boot();
  const r = R[id] = {};
  await p.evaluate(async (id) => { __round.save.settings.easy = false; __round.save.energy = 250; if (__round.ch.id !== id) await __round.swapCharacter(id); __round.clubIdx = 0; __round.enterAim(); __round.camMode = 'normal'; }, id);
  await sleep(1200);
  r.loaded = await p.evaluate(() => !!__round.actor.charge && { atlas: __round.actor.charge.def.atlas, total: __round.actor.charge.anim.total });
  const e0 = await p.evaluate(() => __round.save.energy);
  // 1) 啟動 → 正向播放 → 保持
  await p.evaluate(() => __round.armSkill('comet'));
  const fwd = await sample("c.anim.phase === 'CHARGED_HOLD'");
  r.forward = fwd.filter(x => x[1] === 'CHARGING').map(x => x[2]);
  r.holdAt = fwd.find(x => x[1] === 'CHARGED_HOLD')?.[0];
  r.forwardFramesSeen = [...new Set(r.forward)].join(',');
  await shot(`${id}_hold`);
  const h0 = await p.evaluate(() => __round.perf.renders ?? 0); await sleep(3000);
  const hold = await sample('true'); r.holdStable = hold.every(x => x[1] === 'CHARGED_HOLD' && x[2] === 7);
  r.glowParticles = await p.evaluate(() => __round.glow.parts.filter(x => x.isEnabled()).length);
  // 保持中仍可調整方向、擊球點
  r.adjustDuringHold = await p.evaluate(() => { const h = __round.heading; __round.headHold = 1; return new Promise(res => setTimeout(() => { __round.headHold = 0; res(Math.abs(__round.heading - h) > 0.001 && __round.actor.charge.anim.phase === 'CHARGED_HOLD'); }, 400)); });
  // 2) 取消 → 倒轉
  await p.evaluate(() => __round.armSkill(null));
  const rev = await sample("c.anim.phase === 'IDLE'");
  r.reverse = rev.filter(x => x[1] === 'CANCELLING').map(x => x[2]);
  r.reverseMonotonic = r.reverse.every((f, i) => i === 0 || f <= r.reverse[i - 1]);
  r.reverseStartFrame = r.reverse[0]; r.endPhase = rev[rev.length - 1][1];
  r.energyAfterCancel = await p.evaluate(() => __round.save.energy) === e0;
  // 3) 半途取消再啟動：從目前影格續播
  await p.evaluate(() => __round.armSkill('comet')); await sample('c.anim.frame >= 5');
  await p.evaluate(() => __round.armSkill(null)); await sample('c.anim.frame <= 3');
  const mid = await p.evaluate(() => ({ f: __round.actor.charge.anim.frame, t: __round.actor.charge.anim.t, ph: __round.actor.charge.anim.phase }));
  await p.evaluate(() => __round.armSkill('comet'));
  const re = await p.evaluate(() => new Promise(res => requestAnimationFrame(() => res({ f: __round.actor.charge.anim.frame, ph: __round.actor.charge.anim.phase, t: __round.actor.charge.anim.t }))));
  r.resume = { from: mid, to: re, ok: mid.ph === 'CANCELLING' && re.ph === 'CHARGING' && Math.abs(re.f - mid.f) <= 1 };
  // 連點
  await p.evaluate(() => { for (let i = 0; i < 10; i++) __round.armSkill('comet'); });
  r.rapidClicks = (await sample("c.anim.phase === 'CHARGED_HOLD'")).map(x => x[2]).every((f, i, a) => i === 0 || f >= a[i - 1]);
  // 4) 正式擊球：從頂點接續下桿；接觸影格才發球；能量此時才扣
  const e1 = await p.evaluate(() => __round.save.energy);
  const seq = await p.evaluate(async () => {
    const log = []; const A = __round.actor; const ph0 = A.charge.anim.phase;
    __round.state = 'bar'; __round.meter.phase = 2; __round.meter.power = 92; __round.meter.accPos = 10; __round.cmd = [...__round.armed.cmd];
    __round.doImpact();
    const t0 = performance.now();
    while (performance.now() - t0 < 90000 && __round.state !== 'flight') { log.push([Math.round(performance.now() - t0), A.charge.anim.phase, A.animName, A.idx, __round.state, __round.save.energy]); await new Promise(r => setTimeout(r, 20)); }
    log.push([Math.round(performance.now() - t0), A.charge.anim.phase, A.animName, A.idx, __round.state, __round.save.energy]);
    return { ph0, log };
  });
  r.commitFrom = seq.ph0;
  r.swingStartIdx = seq.log[0][3]; r.swingIdxSeq = [...new Set(seq.log.map(x => x[3]))].join(',');
  r.energyDuringDownswing = [...new Set(seq.log.filter(x => x[4] === 'swing').map(x => x[5]))].join(',');
  r.phases = [...new Set(seq.log.map(x => x[1]))].join('>');
  const launchAt = seq.log.find(x => x[4] === 'flight');
  r.ballFliesAt = launchAt ? launchAt[0] : null;
  r.energyBeforeCommit = e1; r.energyAfter = seq.log[seq.log.length - 1][5];

}
// 換角色殘留檢查（保持中換角色）
await boot();
R.swapLeftover = await p.evaluate(async () => {
  __round.save.energy = 250; __round.armSkill('comet'); await new Promise(r => setTimeout(r, 1300));
  const before = __round.actor.charge?.anim.phase;
  const oldTex = __round.actor.charge.tex; await __round.swapCharacter(__round.ch.id === 'futo' ? 'soma' : 'futo'); window.__oldTexDisposed = !__round.scene.textures.includes(oldTex);
  await new Promise(r => setTimeout(r, 100));
  const glowOn = __round.glow.parts?.some(x => x.isEnabled());
  return { before, after: __round.actor.charge?.anim.phase, armedKept: !!__round.armed, glowEnabled: glowOn, oldTexDisposed: window.__oldTexDisposed, newChar: __round.ch.id, newCharge: __round.actor.charge?.def.id };
});
// 效能：保持期間每秒 UV 更新次數、貼圖數、繪製呼叫、解碼記憶體
R.perf = await p.evaluate(async () => {
  for (let i = 0; i < 40 && __round.actor.charge?.anim.phase !== 'CHARGED_HOLD'; i++) await new Promise(r => setTimeout(r, 100));
  const c = __round.actor.charge; let uv = 0; const tex = c.tex; let last = tex.uOffset + tex.vOffset * 10;
  const t0 = performance.now(); let frames = 0;
  await new Promise(res => { const f = () => { frames++; const v = tex.uOffset + tex.vOffset * 10; if (v !== last) { uv++; last = v; } if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
  const sc = __round.scene;
  return { holdUvChanges2s: uv, textures: sc.textures.length, meshes: sc.meshes.length, lights: sc.lights.length, postProcesses: sc.postProcesses.length };
});
console.log(JSON.stringify(R, null, 1));
console.log('errors', errs.join('\n') || 'none');
await b.close();
