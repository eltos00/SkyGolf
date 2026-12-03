// 效能短測探針：以 headless Chrome（SwiftShader 軟體 GPU）量測「可計數」的指標
// 用法：node tools/perf_probe.mjs <baseURL> <out.json> [w h dpr]
// 注意：SwiftShader 以 CPU 模擬 GPU，FPS／幀時間的絕對值不代表手機實際表現；
//       可信的是「次數類」指標：rAF 次數、實際渲染次數、Draw Calls、三角形、貼圖、Context、監聽器、計時器。
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const base = process.argv[2] || 'http://localhost:4173/';
const out = process.argv[3] || '/tmp/perf.json';
const W = +(process.argv[4] || 640), H = +(process.argv[5] || 288), DPR = +(process.argv[6] || 1);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: DPR, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));

// 在任何程式碼執行前安裝計數器
await page.evaluateOnNewDocument(() => {
  const P = (window.__probe = { raf: 0, rafMs: 0, timeouts: 0, intervalsActive: 0, glContexts: 0, listeners: 0, listenersAll: 0, renders: 0 });
  const rAF = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => rAF((t) => { P.raf++; const s = performance.now(); cb(t); P.rafMs += performance.now() - s; });
  const sT = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...a) => { P.timeouts++; return sT(fn, ms, ...a); };
  const sI = window.setInterval.bind(window), cI = window.clearInterval.bind(window);
  window.setInterval = (fn, ms, ...a) => { P.intervalsActive++; return sI(fn, ms, ...a); };
  window.clearInterval = (id) => { P.intervalsActive--; return cI(id); };
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) {
    const had = this.__ctx; const c = gc.call(this, type, ...a);
    if (c && !had && /webgl/.test(type)) { P.glContexts++; this.__ctx = true; }
    return c;
  };
  const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
  // 只統計 window／document 上的監聽器：DOM 元素被移除後其監聽器會隨元素回收，不算洩漏
  const glob = (t) => t === window || t === document;
  const keys = new Set();
  EventTarget.prototype.addEventListener = function (type, fn, o) { P.listenersAll++; if (glob(this)) { const k = (this === window ? 'w' : 'd') + type; if (!fn.__id) fn.__id = Math.random(); const kk = k + fn.__id + !!(o && (o === true || o.capture)); if (!keys.has(kk)) { keys.add(kk); P.listeners++; } } return add.call(this, type, fn, o); };
  EventTarget.prototype.removeEventListener = function (type, fn, o) { P.listenersAll--; if (glob(this) && fn && fn.__id) { const kk = (this === window ? 'w' : 'd') + type + fn.__id + !!(o && (o === true || o.capture)); if (keys.delete(kk)) P.listeners--; } return rem.call(this, type, fn, o); };
});

async function snapshot(label, ms) {
  await page.evaluate(() => {
    const r = window.__round; if (!r || r.__hooked) return; r.__hooked = true; r.__r = 0;
    const e = r.engine, sc = r.scene;
    sc.onBeforeRenderObservable.add(() => { r.__dc0 = e._drawCalls.current; });
    sc.onAfterRenderObservable.add(() => { r.__dc = e._drawCalls.current - r.__dc0; r.__r++; });
  });
  const a = await page.evaluate(() => ({ ...window.__probe, t: performance.now(), renders: window.__round?.__r ?? null }));
  await sleep(ms);
  const b = await page.evaluate(() => {
    const r = window.__round; const P = window.__probe;
    let scene = null;
    if (r && r.scene) {
      const e = r.engine, s = r.scene;
      scene = {
        drawCallsPerFrame: r.__dc ?? null,
        triangles: Math.round(s.getActiveIndices() / 3),
        activeMeshes: s.getActiveMeshes().length,
        meshes: s.meshes.length, materials: s.materials.length, textures: s.textures.length,
        geometries: s.geometries.length, particleSystems: s.particleSystems.length,
        renderW: e.getRenderWidth(), renderH: e.getRenderHeight(), hwScaling: e.getHardwareScalingLevel(),
        cssW: innerWidth, cssH: innerHeight, dpr: devicePixelRatio,
        state: r.state, perf: r.perf ? r.perf.snapshot?.() : null,
      };
    }
    return { ...P, t: performance.now(), renders: r?.__r ?? null, scene, canvases: document.querySelectorAll('canvas').length };
  });
  const sec = (b.t - a.t) / 1000;
  const res = {
    label, seconds: +sec.toFixed(2),
    rafPerSec: +((b.raf - a.raf) / sec).toFixed(2),
    rafCpuMsAvg: b.raf - a.raf ? +((b.rafMs - a.rafMs) / (b.raf - a.raf)).toFixed(2) : 0,
    rendersPerSec: b.renders != null && a.renders != null ? +((b.renders - a.renders) / sec).toFixed(2) : '未提供',
    timeoutsPerSec: +((b.timeouts - a.timeouts) / sec).toFixed(2),
    intervalsActive: b.intervalsActive, glContextsCreatedTotal: b.glContexts, listenersNet: b.listeners, canvases: b.canvases, scene: b.scene,
  };
  console.log(JSON.stringify(res));
  return res;
}

const results = { env: { W, H, DPR, gpu: 'SwiftShader（軟體模擬，非手機 GPU）' }, tests: [] };
// 測試一：大廳靜置、角色選擇靜置
await page.goto(base + '?lobby', { waitUntil: 'load' }); await sleep(2500);
results.tests.push(await snapshot('T1 大廳靜置', 4000));
await page.goto(base + '?select', { waitUntil: 'load' }); await sleep(2500);
results.tests.push(await snapshot('T1 角色選擇靜置', 4000));
// 測試二：進入球場 → 瞄準靜置 → 擊球 → 等待球停止
await page.goto(base + '?play', { waitUntil: 'load' }); await sleep(6000);
results.tests.push(await snapshot('T2 球場瞄準靜置', 6000));
await page.evaluate(() => { const r = window.__round; r.lookMode = true; r.camYawOff = 0.4; });
results.tests.push(await snapshot('T2 拖曳視角後', 3000));
// 擊球：直接用遊戲內部流程（自動三下）
await page.keyboard.press('Space'); await sleep(400); await page.keyboard.press('Space'); await sleep(500);
results.tests.push(await snapshot('T2 力量條操作中', 1500));
await page.keyboard.press('Space');
results.tests.push(await snapshot('T2 揮桿＋飛行', 6000));
await sleep(8000);
results.tests.push(await snapshot('T2 球停止後', 4000));
// 測試四：頁面隱藏
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
results.tests.push(await snapshot('T4 頁面隱藏', 3000));
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
results.tests.push(await snapshot('T4 恢復前景', 2000));
// 測試三：反覆進出球場五次
const before = await page.evaluate(() => ({ ...window.__probe }));
for (let i = 0; i < 5; i++) {
  await page.evaluate(() => window.__skygolfLobby && window.__skygolfLobby()); await sleep(1200);
  await page.evaluate(() => window.__skygolfRestart && window.__skygolfRestart()); await sleep(5000);
}
await page.evaluate(() => window.__skygolfLobby && window.__skygolfLobby()); await sleep(1500);
const after = await page.evaluate(() => ({ ...window.__probe, canvases: document.querySelectorAll('canvas').length, mem: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }));
results.tests.push({ label: 'T3 反覆進出球場 5 次（回到大廳後）', windowDocListenersDelta: after.listeners - before.listeners, allTargetsListenersDelta: after.listenersAll - before.listenersAll, glContextsCreated: after.glContexts - before.glContexts, intervalsActive: after.intervalsActive, canvasesNow: after.canvases, jsHeapMB: after.mem });
console.log(JSON.stringify(results.tests.at(-1)));
results.errors = errors;
fs.writeFileSync(out, JSON.stringify(results, null, 1));
await browser.close();
