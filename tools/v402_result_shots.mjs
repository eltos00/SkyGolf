import puppeteer from 'puppeteer-core';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const b = await puppeteer.launch({ protocolTimeout: 600000, executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(); await p.setViewport({ width: 915, height: 412, deviceScaleFactor: 2 });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('http://localhost:4173/?play', { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 200; i++) { if (await p.evaluate(() => window.__round?.state === 'aim')) break; await sleep(500); }
const stats = (o) => ({ gp: 0, perfects: 0, specials: 0, spinShots: 0, streak: 0, energy: 100, longestDrive: 0, longestHoled: 0, longestPutt: 0, birdies: 0, eagles: 0, hio: 0, byCat: {}, ...o });
const ev = (id, cat, key) => ({ id, cat, key, gp: 0, label: '' });
await p.evaluate((S1, S2) => {
  __round.save.chars.haneu = { level: 2, exp: 350, alloc: [0,0,0,0,0], unspent: 1, holes: 0, matches: 0, ach: [] };
  const log = [{ charId: 'haneu', events: [{ id: 'a', cat: 'perfect', key: 'PERFECT' }, { id: 'b', cat: 'spin', key: 'top' }] }, { charId: 'haneu', events: [{ id: 'c', cat: 'score', key: 'BIRDIE' }, { id: 'd', cat: 'lucky', key: 'chip' }] }];
  window.__res = { strokes: 3, par: 4, name: 'BIRDIE', perfects: 1, longest: 210, skillUsed: 0, holeInOne: false, stats: S1, charId: 'haneu', shotLog: log, holed: true,
    versus: { outcome: 'win', level: 'normal', cpuStats: S2, cpuStrokes: 4, cpuResult: 'PAR', cpuName: '天空旅人', cpuCharId: 'sena', decided: 'strokes', myName: '海風之星' } };
  __round.onFinish(window.__res);
}, stats({ gp: 2850, perfects: 4, specials: 2, longestDrive: 285, longestHoled: 28.6, birdies: 1, byCat: { perfect: 40, score: 100 } }), stats({ gp: 1920, perfects: 3, specials: 1, longestDrive: 272, longestHoled: 16.4 }));
await sleep(2500);
await p.evaluate(() => document.querySelectorAll('.overlay.lvup').forEach(o => o.remove()));
await p.screenshot({ path: '/tmp/sgt/rs_vs.png' });
await p.evaluate(() => document.querySelector('[data-a="grow"]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
await sleep(800);
await p.evaluate(() => document.querySelectorAll('.overlay.lvup').forEach(o => o.remove()));
await p.screenshot({ path: '/tmp/sgt/rs_grow.png' });
// 單人
await p.evaluate(() => { document.querySelectorAll('.overlay').forEach(o => o.remove()); const r = { ...window.__res }; delete r.versus; __round.onFinish(r); });
await sleep(2200);
await p.evaluate(() => document.querySelectorAll('.overlay.lvup').forEach(o => o.remove()));
await p.screenshot({ path: '/tmp/sgt/rs_solo.png' });
await p.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 }); await sleep(600);
await p.screenshot({ path: '/tmp/sgt/rs_solo_tab.png' });
console.log('errors', errs.join('\n') || 'none');
await b.close();
