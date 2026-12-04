// V4.0 介面短測：擊球點記憶、結算成長區、LEVEL UP 演出、選角成長列與能力培養、快速開始記憶（headless Chrome）
// 用法：npm run build && npx vite preview --port 4173 & node tools/v40_ui_probe.mjs（截圖輸出 /tmp/sgt/）
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
fs.mkdirSync('/tmp/sgt', { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ protocolTimeout: 600000, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 915, height: 412, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
const R = (fn, ...a) => page.evaluate(fn, ...a);
const log = (...a) => console.log(...a);
const waitAim = async () => { for (let i = 0; i < 160; i++) { if (await R(() => !!window.__round && window.__round.state === 'aim')) return true; await sleep(500); } return false; };
const tap = async (sel) => { const h = await page.$(sel); if (!h) return false; const b = await h.boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); return true; };

await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
await sleep(1500);
await page.goto('http://localhost:4173/?play', { waitUntil: 'domcontentloaded' });
log('aim', await waitAim());
await sleep(1500);
log('first-login lastMode', JSON.stringify(await R(() => __round.save.lastMode)), '(?play 進入單人後記錄為 solo)');

// 1) 擊球點記憶：設定 → 下一桿（重新進入瞄準）仍保留；換推桿為中央；換回保留
await R(() => { __round.setSpin({ x: 0.5, y: -0.6 }); });
await sleep(800);
log('spin saved', JSON.stringify(await R(() => __round.save.spin)));
await R(() => { __round.enterAim(); });
log('after re-aim spin', JSON.stringify(await R(() => __round.spin)));
await R(() => { const i = __round.clubIdx; for (let k = 0; k < 20; k++) { __round.clubIdx = k; if (__round.club.type === 'putter') break; } __round.syncSpinToClub(); window.__ci = i; });
log('putter spin', JSON.stringify(await R(() => __round.spin)), 'stored', JSON.stringify(await R(() => __round.save.spin)));
await R(() => { __round.clubIdx = window.__ci; __round.syncSpinToClub(); });
log('back to club spin', JSON.stringify(await R(() => __round.spin)));

// 2) 結算：晴羽 Lv.1，Lv.2（350/363）單人 Birdie＋PERFECT＋旋轉球 → 升到 Lv.3
await R(() => { __round.save.chars.haneu = { level: 2, exp: 350, alloc: [0, 0, 0, 0, 0], unspent: 1, holes: 0, matches: 0, ach: [] }; });
await R(() => {
  const ev = (id, cat, key) => ({ id, cat, key, gp: 0, label: '' });
  const log = [{ charId: 'haneu', events: [ev('a', 'perfect', 'PERFECT'), ev('b', 'spin', 'BACK')] }, { charId: 'haneu', events: [ev('c', 'special', 'X')] }, { charId: 'haneu', events: [ev('d', 'score', 'BIRDIE'), ev('e', 'lucky', 'chip')] }];
  __round.onFinish({ strokes: 3, par: 4, name: 'BIRDIE', perfects: 1, longest: 200, skillUsed: 0, holeInOne: false, stats: __round.stats ?? {}, charId: 'haneu', shotLog: log, holed: true });
});
await sleep(600);
await R(() => { window.__lvHide = document.createElement('style'); __lvHide.textContent = '.lvup{display:none!important}'; document.head.append(__lvHide); });
await sleep(1300);
await page.screenshot({ path: '/tmp/sgt/v40_result.png' });
await R(() => __lvHide.remove());
log('growth section', await R(() => document.querySelector('[data-growth]')?.innerText.replace(/\s+/g, ' ')));
await sleep(1200);
await page.screenshot({ path: '/tmp/sgt/v40_lvup.png' });
log('lvup shown', await R(() => !!document.querySelector('.lvup-art')), await R(() => document.querySelector('.lvup-art .p1')?.innerText));
log('haneu after', JSON.stringify(await R(() => window.__round?.save.chars.haneu ?? null)));

// 3) 前往培養 → 全畫面能力培養
await tap('.lvup-btns [data-a="train"]');
await sleep(1800);
await page.screenshot({ path: '/tmp/sgt/v40_train.png' });
log('train screen', await R(() => !!document.querySelector('.tr-full')), await R(() => document.querySelector('.tr-left')?.innerText.replace(/\s+/g, ' ')));
// 力量 +2、旋轉 +1（只有 2 點，第三下應無效）、力量 −1 → 確認
for (const [i, d] of [[0, 1], [0, 1], [3, 1], [0, -1]]) { await tap(`.tr-full .tr-row button[data-i="${i}"][data-d="${d}"]`); await sleep(150); }
log('draft', await R(() => [...document.querySelectorAll('.tr-full .tr-v')].map(e => e.innerText.replace(/\s+/g, '')).join(' | ')), 'left', await R(() => document.querySelector('.tr-left b')?.textContent));
await page.screenshot({ path: '/tmp/sgt/v40_train2.png' });
await tap('.tr-foot [data-a="ok"]'); await sleep(500);
log('after ok saved', JSON.stringify(await R(() => { const c = window.__round?.save?.chars?.haneu; return c && { a: c.alloc, u: c.unspent }; })));
// 自動分配（剩 1 點）→ 返回時跳出遊戲內確認 → 放棄
await tap('.tr-foot [data-a="auto"]'); await sleep(200);
log('auto draft', await R(() => [...document.querySelectorAll('.tr-full .tr-bd')].map(e => e.innerText.replace(/\s+/g, '')).join(' | ')));
await tap('.tr-foot [data-a="back"]'); await sleep(300);
log('ask shown', await R(() => !!document.querySelector('.tr-ask')));
await tap('.tr-ask [data-q="yes"]'); await sleep(600);
await page.screenshot({ path: '/tmp/sgt/v40_select.png' });
log('select lv', await R(() => document.querySelector('.sel-lv')?.innerText.replace(/\s+/g, '')), 'exp', await R(() => document.querySelector('.sel-expt')?.innerText.replace(/\s+/g, ' ')), 'head', await R(() => document.querySelector('.sel-stathead')?.innerText.replace(/\s+/g, ' ')));
log('stat nums', await R(() => [...document.querySelectorAll('.sel-num')].map(e => e.textContent).join(',')), 'cardLv', await R(() => document.querySelector('.sel-lvtag')?.textContent));
// 重新配點：收回力量 1 點 → 確認後未分配點數回到 2
await tap('.sel-train'); await sleep(800);
await tap('.tr-full .tr-row button[data-i="0"][data-d="-1"]'); await sleep(150);
await tap('.tr-foot [data-a="ok"]'); await sleep(400);
log('respec', await R(() => document.querySelector('.tr-left b')?.textContent));
await tap('.tr-foot [data-a="back"]'); await sleep(400);
// 角色詳情
await tap('.sel-detail'); await sleep(500);
await page.screenshot({ path: '/tmp/sgt/v40_detail.png' });
log('detail', await R(() => document.querySelector('.sd-rec')?.innerText.replace(/\s+/g, ' ')));
await tap('.sd-box [data-a="close"]'); await sleep(300);

// 4) 重新載入：擊球點、成長、最後模式都從存檔恢復；快速開始進入上次模式
await sleep(1200);
await page.goto('http://localhost:4173/?play', { waitUntil: 'domcontentloaded' });
await waitAim(); await sleep(800);
log('reload: spin', JSON.stringify(await R(() => __round.spin)), 'haneu', JSON.stringify(await R(() => { const c = __round.save.chars.haneu; return { lv: c.level, alloc: c.alloc, unspent: c.unspent }; })), 'lastMode', JSON.stringify(await R(() => __round.save.lastMode)));
await R(() => { __round.save.lastMode = { kind: 'practice' }; });
await R(() => window.__skygolfLobby());
await sleep(1200);
await tap('button[aria-label="快速開始"]');
await waitAim(); await sleep(500);
log('quick start (lastMode practice) → practice?', await R(() => __round.practice));
log('errors', errors.length ? errors.join('\n') : 'none');
await browser.close();
