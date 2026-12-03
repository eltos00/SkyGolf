// 對戰電腦自動測試：玩家回合以「輕鬆模式」計算 + 完美擊球代打，電腦回合交給 AI，飛行一律略過以加速
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://localhost:4173/';
const level = process.argv[3] || 'normal';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 320, height: 144 });
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.evaluateOnNewDocument(() => { localStorage.setItem('skygolf_save', JSON.stringify({ created: true, name: '測試玩家', charId: 'haneu', settings: { quality: 'saver' }, stats: { shots: 10 } })); });
await page.goto(base + '?lobby', { waitUntil: 'load' });
await new Promise(r => setTimeout(r, 2000));
await page.evaluate((lv) => window.__skygolfVersus('sena', lv), level);
const log = []; const t0 = Date.now(); let lastKey = '';
while (Date.now() - t0 < 520000) {
  await new Promise(r => setTimeout(r, 700));
  const st = await page.evaluate(() => {
    const r = window.__round; const res = document.querySelector('.res-vs');
    if (res) return { done: true, text: res.innerText.replace(/\n+/g, ' | ') };
    if (!r || !r.sides?.length) return { wait: true };
    if (r.state === 'flight') r.skipFlight();
    if (r.state === 'aim' && !r.isCpu && !window.__acting) {
      window.__acting = true; r.skillChoice = null; r.computeEasy(); r.updateZones();
      r.meter.power = r.easyPlan.power; r.meter.accPos = 10;   // BAR.center = 10：完美擊球
      r.doImpact(); setTimeout(() => window.__acting = false, 500);
    }
    return { turn: r.turn, cpu: r.isCpu, state: r.state, sides: r.sides.map(s => `${s.cpu ? 'CPU' : 'P'}:${s.strokes}${s.done ? '(' + s.result + ')' : ''}@${s.ballPos.map(v => v.toFixed(0)).join(',')}`).join('  ') };
  });
  if (st.done) { log.push('RESULT ' + st.text); break; }
  const key = JSON.stringify(st); if (key !== lastKey) { log.push(((Date.now() - t0) / 1000).toFixed(0) + 's ' + key); lastKey = key; }
}
await page.screenshot({ path: '/tmp/v34/versus_result.png' });
console.log(log.join('\n')); console.log('errors', errs);
await browser.close();
