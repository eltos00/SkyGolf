import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://localhost:5174';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const out = {};
for (const mode of ['balanced', 'saver', 'high']) {
  const page = await browser.newPage();
  await page.goto(`${base}/tools/perf/limiter.html?mode=${mode}`, { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 1500));
  const res = {};
  for (const st of ['aimIdle', 'aimActive', 'bar', 'swing', 'flight', 'stopped', 'paused', 'hidden']) {
    await page.evaluate((st) => {
      const pm = window.__pm;
      if (st === 'hidden') { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); pm.setState('aimIdle'); return; }
      pm.setState(st === 'aimActive' ? 'aimIdle' : st);
      window.__keep = st === 'aimActive' ? setInterval(() => pm.poke(), 300) : (clearInterval(window.__keep), 0);
    }, st);
    await new Promise(r => setTimeout(r, 500));
    const a = await page.evaluate(() => ({ r: window.__pm.renders, t: performance.now() }));
    await new Promise(r => setTimeout(r, 3000));
    const b = await page.evaluate(() => ({ r: window.__pm.renders, t: performance.now() }));
    res[st] = +((b.r - a.r) / ((b.t - a.t) / 1000)).toFixed(1);
  }
  out[mode] = res;
  await page.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
