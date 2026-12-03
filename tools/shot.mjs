import puppeteer from 'puppeteer-core';
const url = process.argv[2]; const out = process.argv[3]; const wait = +(process.argv[4]||2500);
const w = +(process.argv[5]||1280), h = +(process.argv[6]||720);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
const logs=[]; page.on('console', m => logs.push(m.type()+': '+m.text())); page.on('pageerror', e => logs.push('PAGEERR: '+e.message));
await page.goto(url, { waitUntil: 'load', timeout: 120000 });
await new Promise(r=>setTimeout(r, wait));
const actions = process.argv[7] ? JSON.parse(process.argv[7]) : [];
for (const a of actions) {
  if (a.key) { await page.keyboard.down(a.key); await new Promise(r=>setTimeout(r, 30)); await page.keyboard.up(a.key); }
  if (a.hold) { await page.keyboard.down(a.hold); await new Promise(r=>setTimeout(r, a.ms)); await page.keyboard.up(a.hold); }
  if (a.wait) await new Promise(r=>setTimeout(r, a.wait));
  if (a.shot) await page.screenshot({ path: a.shot });
  if (a.eval) logs.push('EVAL: '+JSON.stringify(await page.evaluate(a.eval)));
}
await page.screenshot({ path: out });
console.log(logs.filter(l=>!l.includes('Babylon.js v') && !l.includes('GL Driver')).slice(0,40).join('\n'));
await browser.close();
