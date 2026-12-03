// 測試五：相同擊球參數在不同省電模式下，擊球模擬結果（落點、距離、事件）是否完全一致
import puppeteer from 'puppeteer-core';
const base = process.argv[2] || 'http://localhost:4173/';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const out = {};
for (const mode of ['saver', 'balanced', 'high']) {
  const page = await browser.newPage();
  await page.setViewport({ width: 320, height: 144 });
  await page.evaluateOnNewDocument((mode) => {
    const s = JSON.parse(localStorage.getItem('skygolf_save') || 'null') || {};
    s.created = true; s.settings = { ...(s.settings || {}), quality: mode, easy: false }; s.stats = { ...(s.stats || {}), shots: 10 };
    localStorage.setItem('skygolf_save', JSON.stringify(s));
  }, mode);
  await page.goto(base + '?play', { waitUntil: 'load' });
  await new Promise(r => setTimeout(r, 6000));
  out[mode] = await page.evaluate(async () => {
    const r = window.__round;
    r.heading = 0.05; r.clubIdx = 0; r.meter.power = 87.5; r.meter.accPos = r.meter.accPos ?? 0;
    r.meter.accPos = 51.25;
    r.doImpact();
    for (let i = 0; i < 200 && !r.play; i++) await new Promise(q => setTimeout(q, 100));   // 等揮桿接觸影格發球
    const res = r.play.res;
    let h = 0; for (const v of res.samples) h = (h * 31 + Math.round(v * 1000)) | 0;
    const last = res.samples.slice(-3).map(v => +v.toFixed(4));
    const fpsTarget = r.perf.targetFps;
    r.skipFlight();
    await new Promise(q => setTimeout(q, 4000));
    return { perfMode: r.perf.effective, fpsDuringFlight: fpsTarget, samplesHash: h, duration: +res.duration.toFixed(4), events: res.events.length, landing: last, ballAfter: r.ballPos.map(v => +v.toFixed(4)), strokes: r.strokes };
  });
  await page.close();
}
console.log(JSON.stringify(out, null, 1));
await browser.close();
