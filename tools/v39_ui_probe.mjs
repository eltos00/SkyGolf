// V3.9 介面短測：擊球點長按／短按、方向指令、錯誤指令、待確認獎金、對戰結算版面（headless Chrome）
// 用法：npm run build && npx vite preview --port 4173 & node tools/v39_ui_probe.mjs（截圖輸出 /tmp/sgt/）
import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ protocolTimeout: 600000, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto('http://localhost:4173/?play', { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 120; i++) { if (await page.evaluate(() => !!window.__round && window.__round.state === 'aim')) break; await sleep(500); }
await sleep(2500);
const R = (fn, ...a) => page.evaluate(fn, ...a);
const log = (...a) => console.log(...a);
const shot = await page.$('.shotbtn'); const sb = await shot.boundingBox();
const cx = sb.x + sb.width / 2, cy = sb.y + sb.height / 2;
log('state', await R(() => __round.state), 'club', await R(() => __round.club.id), 'easy', await R(() => __round.easy));
if (await R(() => __round.easy)) await R(() => __round.toggleEasy());   // 方向指令測試使用標準模式（輕鬆模式會自動輸入指令）
await sleep(300);
// 1) 長按 → 面板展開，不觸發擊球；拖曳 → 放開保存
await page.mouse.move(cx, cy); await page.mouse.down(); await sleep(150);
log('150ms (still short): panel', await R(() => __round.hud.spinPanelOpen), 'state', await R(() => __round.state));
await sleep(650);
log('long-press panel open:', await R(() => __round.hud.spinPanelOpen), 'state', await R(() => __round.state));
for (let k = 1; k <= 8; k++) { await page.mouse.move(cx + k * 2, cy + k * 9); await sleep(20); }
await sleep(200);
await page.screenshot({ path: '/tmp/sgt/ui_panel.png' });
await page.mouse.up(); await sleep(250);
log('after release: panel', await R(() => __round.hud.spinPanelOpen), 'state', await R(() => __round.state), 'spin', JSON.stringify(await R(() => __round.spin)), 'strength', (await R(() => __round.spinR)).toFixed(2));
// 2) 短按 → 開始擊球（放開時）
await page.mouse.move(cx, cy); await page.mouse.down(); await sleep(60); await page.mouse.up(); await sleep(150);
log('short press → state', await R(() => __round.state), 'phase', await R(() => __round.meter.phase));
// 介面截圖用：凍結在力量鎖定後（第二階段），以真實 pointer 事件點擊方向鍵
await R(() => { const r = window.__round; r.state = 'bar'; r.meter.phase = 2; r.meter.power = 74; r.meter.t2 = performance.now(); r.meter.riseEnd = performance.now() + 1e9; r.renderCmd(); });
await sleep(200);
log('frozen phase2: dpad on', await R(() => __round.hud.dpad.classList.contains('on')));
await page.screenshot({ path: '/tmp/sgt/ui_cmd0.png' });
const dD = await page.$('.dkD'); const db = await dD.boundingBox();
await page.mouse.click(db.x + db.width / 2, db.y + db.height / 2); await sleep(150);
log('after 1st ↓ (real click): cmd', JSON.stringify(await R(() => __round.cmd)));
await page.mouse.click(db.x + db.width / 2, db.y + db.height / 2); await sleep(150);
log('after 2nd ↓: cmd', JSON.stringify(await R(() => __round.cmd)), 'fail', await R(() => __round.cmdFail), 'dpad hidden', await R(() => !__round.hud.dpad.classList.contains('on')));
await page.screenshot({ path: '/tmp/sgt/ui_cmd2.png' });
// 實際擊球（頁面內計時）：開始 → 鎖定 → 方向鍵 ↓↓（pointer 事件）→ 游標回到中心時精準擊球
await R(() => { const r = window.__round; r.state = 'aim'; r.meter.phase = 0; r.cmd = []; r.cmdFail = false; });
// 精準擊球的時間點由計算得出（軟體繪圖幀率過低，無法以畫面輪詢命中精準區）
await R(() => {
  const r = window.__round, d = document.querySelector('.dkD');
  const tap = () => d.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch' }));
  r.shotPress(performance.now());
  r.meter.lock(r.meter.t1 + 0.74 * 1800); r.renderCmd();
  tap(); tap();
  const ts = r.meter.riseEnd + (100 - 10) / 66 * 1000;
  r.meter.impact(ts); r.doImpact();
});
const waitState = async (st, n = 240) => { for (let i = 0; i < n; i++) { if (await R((x) => __round.state === x, st)) return true; await sleep(250); } return false; };
await waitState('flight');
await sleep(400);
await page.screenshot({ path: '/tmp/sgt/ui_launch.png' });
log('play grade', await R(() => __round.play?.grade), 'spinShot', await R(() => __round.play?.spinShot?.id), 'gp at launch (perfect+spin)', await R(() => __round.stats.gp));
await R(() => __round.skipFlight());
await waitState('wait');
await sleep(300);
log('after flight gp', await R(() => __round.stats.gp), JSON.stringify(await R(() => ({ perfects: __round.stats.perfects, spin: __round.stats.spinShots, streak: __round.stats.streak, byCat: __round.stats.byCat }))));
await page.screenshot({ path: '/tmp/sgt/ui_after.png' });
await waitState('aim');
// 3) 錯誤指令：取消特殊資格但仍可擊球
await R(() => __round.setSpin({ x: 0, y: -0.9 }));
await R(() => { const r = window.__round; r.shotPress(performance.now()); r.meter.lock(r.meter.t1 + 0.7 * 1800); r.renderCmd(); r.inputArrow('U'); });
log('wrong cmd → fail', await R(() => __round.cmdFail), 'dpad on', await R(() => __round.hud.dpad.classList.contains('on')), 'state', await R(() => __round.state));
await page.screenshot({ path: '/tmp/sgt/ui_wrong.png' });
await R(() => { const r = window.__round; r.meter.impact(r.meter.riseEnd + 90 / 66 * 1000); r.doImpact(); });
await waitState('flight');
log('wrong cmd shot launched: grade', await R(() => __round.play?.grade), 'spinShot', await R(() => __round.play?.spinShot?.id ?? null), '(normal shot still played)');
await R(() => __round.skipFlight()); await waitState('aim');
// 4) 待確認獎金與成功／破裂演出（介面）
await R(() => { __round.hud.pendingShow('putt'); __round.hud.pendingSet(215); });
await sleep(400); await page.screenshot({ path: '/tmp/sgt/ui_pending.png' });
await R(() => __round.hud.pendingFail()); await sleep(330); await page.screenshot({ path: '/tmp/sgt/ui_shatter.png' }); await sleep(600);
await R(() => __round.hud.pendingConfirm(2102, 'hio', 0)); await sleep(700); await page.screenshot({ path: '/tmp/sgt/ui_hio.png' }); await sleep(2200);
await R(() => __round.hud.perfectArt(30, 1500)); await sleep(500); await page.screenshot({ path: '/tmp/sgt/ui_perfect.png' }); await sleep(1200);
await R(() => __round.hud.pendingConfirm(400, 'chip', 0)); await sleep(700); await page.screenshot({ path: '/tmp/sgt/ui_chip.png' }); await sleep(2200);
// 5) 對戰結算畫面（介面版面檢查：本機假資料，不送伺服器）
await R(() => { const st = (gp, o) => ({ gp, perfects: 4, specials: 2, spinShots: 1, streak: 0, energy: 0, longestDrive: 285, longestHoled: 26.1, longestPutt: 16.4, birdies: 1, eagles: 0, hio: 0, byCat: { perfect: 40, spin: 45, drive: 20, lucky: 215, score: 100, ...o } });
  __round.state = 'done';
  __round.onFinish({ strokes: 4, par: 4, name: 'PAR', perfects: 4, longest: 285, skillUsed: 2, holeInOne: false, stats: st(2850, {}), charId: 'haneu',
    versus: { outcome: 'win', level: 'normal', cpuName: '雪音', cpuAvatar: 'art/char/yukine/avatar.webp', cpuStrokes: 4, cpuResult: 'PAR', forfeit: false, cpuCharId: 'yukine', cpuStats: st(1920, {}), myName: '海風之星', decided: 'gp' } }); });
await sleep(1200); await page.screenshot({ path: '/tmp/sgt/ui_result.png' });
log('replay btn disabled', await R(() => document.querySelector('#v-replay')?.getAttribute('aria-disabled')));
log('errors', JSON.stringify(errors));
await browser.close();
