// 測試三（WebP）：首次進入各畫面的下載量（全新瀏覽器、無快取）
import puppeteer from 'puppeteer-core';
const base = process.argv[2];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const out = {};
const only = process.argv[3];
for (const [name, q, wait] of [['標題畫面', '', 3000], ['主大廳', '?lobby', 3000], ['角色選擇', '?select', 4000], ['進入球場（手機）', '?play', 30000]].filter(x => !only || x[0] === only)) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 858, height: 386, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const cdp = await page.createCDPSession(); await cdp.send('Network.enable');
  let bytes = 0, imgBytes = 0, n = 0, imgs = 0; const types = {};
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
  const reqType = new Map();
  cdp.on('Network.responseReceived', e => { reqType.set(e.requestId, e.type); n++; if (e.type === 'Image') imgs++; });
  cdp.on('Network.loadingFinished', e => { const t = reqType.get(e.requestId); types[t] = (types[t] || 0) + e.encodedDataLength; });
  const t0 = Date.now();
  await page.goto(base + q, { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, wait));
  const rt = await page.evaluate(() => performance.getEntriesByType('resource').map(e => ({ n: e.name.split('/').slice(3).join('/'), b: e.encodedBodySize || e.transferSize || 0, t: e.initiatorType })));
  const imgs2 = rt.filter(e => /\.(webp|png|gif|jpe?g)/.test(e.n));
  out[name + '（Resource Timing）'] = { files: rt.length, images: imgs2.length, imageMB: +(imgs2.reduce((s, e) => s + e.b, 0) / 1048576).toFixed(2), totalMB: +(rt.reduce((s, e) => s + e.b, 0) / 1048576).toFixed(2), top: imgs2.sort((a, b) => b.b - a.b).slice(0, 8).map(e => `${e.n} ${(e.b / 1024).toFixed(0)}KB`) };
  out[name] = { requests: n, imageRequests: imgs, totalMB: +(bytes / 1048576).toFixed(2), byTypeMB: Object.fromEntries(Object.entries(types).map(([k, v]) => [k, +(v / 1048576).toFixed(2)])) };
  await ctx.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
