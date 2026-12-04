// WebAudio 合成音效（暫用，正式音效見 docs/ART_REQUESTS.md）
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
export const vol = { sfx: 0.8 };
/** 最後一次「明確指定」音效的時間：介面自動音效若在同一次操作已有專屬音效，就不再重複播放 */
let lastExplicit = 0;
const mark = () => { lastExplicit = performance.now(); };
function ac() {
  if (!ctx) { ctx = new (window.AudioContext || (window as any).webkitAudioContext)(); master = ctx.createGain(); master.connect(ctx.destination); }
  if (ctx.state === 'suspended') ctx.resume();
  master!.gain.value = vol.sfx;
  return ctx;
}
export function unlockAudio() { ac(); }
function noise(dur: number) {
  const c = ac(); const b = c.createBuffer(1, Math.max(1, c.sampleRate * dur), c.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = b; return s;
}
function env(g: GainNode, t: number, a: number, peak: number, d: number) {
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}
export function sfxHit(kind: 'wood' | 'iron' | 'putt' | 'perfect') {
  mark();
  const c = ac(), t = c.currentTime;
  const n = noise(0.12), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'bandpass'; f.frequency.value = kind === 'putt' ? 1800 : kind === 'iron' ? 3200 : 2400; f.Q.value = 1.2;
  env(g, t, 0.002, kind === 'putt' ? 0.25 : 0.9, kind === 'putt' ? 0.05 : 0.09);
  n.connect(f).connect(g).connect(master!); n.start(t);
  const o = c.createOscillator(), og = c.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(kind === 'putt' ? 900 : 1400, t); o.frequency.exponentialRampToValueAtTime(300, t + 0.08);
  env(og, t, 0.002, kind === 'putt' ? 0.15 : 0.35, 0.08); o.connect(og).connect(master!); o.start(t); o.stop(t + 0.2);
  if (kind === 'perfect') chime([1318, 1760, 2637], 0.05);
}
export function chime(freqs: number[], step = 0.08, peak = 0.18) {
  mark();
  const c = ac(), t = c.currentTime;
  freqs.forEach((fr, i) => {
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = fr;
    env(g, t + i * step, 0.005, peak, 0.6); o.connect(g).connect(master!); o.start(t + i * step); o.stop(t + i * step + 0.8);
  });
}
export function sfxTick(hi = false) {
  mark();
  const c = ac(), t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'square'; o.frequency.value = hi ? 1200 : 760; env(g, t, 0.001, 0.07, 0.04); o.connect(g).connect(master!); o.start(t); o.stop(t + 0.08);
}
export function sfxLand(soft: boolean) {
  mark();
  const c = ac(), t = c.currentTime, n = noise(0.08), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'lowpass'; f.frequency.value = soft ? 500 : 1200; env(g, t, 0.002, soft ? 0.2 : 0.35, 0.07);
  n.connect(f).connect(g).connect(master!); n.start(t);
}
export function sfxSplash() {
  mark();
  const c = ac(), t = c.currentTime, n = noise(0.7), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'lowpass'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.6);
  env(g, t, 0.01, 0.5, 0.6); n.connect(f).connect(g).connect(master!); n.start(t);
}
export function sfxCup() {
  mark();
  const c = ac(), t = c.currentTime;
  [0, 0.09, 0.15].forEach((d, i) => { const o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = 520 - i * 60; env(g, t + d, 0.001, 0.25, 0.08); o.connect(g).connect(master!); o.start(t + d); o.stop(t + d + 0.15); });
  setTimeout(() => chime([784, 988, 1175, 1568], 0.09, 0.2), 250);
}
export function sfxCheer() {
  mark();
  const c = ac(), t = c.currentTime, n = noise(1.6), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.5; env(g, t, 0.15, 0.35, 1.3);
  n.connect(f).connect(g).connect(master!); n.start(t);
}

// ---------- 介面音效（WebAudio 合成，無需下載檔案） ----------
export type UiSfx = 'click' | 'confirm' | 'back' | 'tab' | 'toggle' | 'error' | 'open' | 'plus' | 'minus' | 'slide' | 'coin';
function tone(type: OscillatorType, f0: number, f1: number, at: number, dur: number, peak: number) {
  const c = ac(), t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(g, t, 0.003, peak, dur); o.connect(g).connect(master!); o.start(t); o.stop(t + dur + 0.05);
}
/** 介面操作音效：點擊、確認、返回、頁籤、切換、錯誤、開啟面板、加減點、滑桿、金幣 */
export function sfxUi(kind: UiSfx = 'click') {
  switch (kind) {
    case 'click': tone('sine', 980, 640, 0, 0.05, 0.16); tone('triangle', 2400, 2400, 0, 0.015, 0.04); break;
    case 'confirm': tone('sine', 880, 880, 0, 0.07, 0.15); tone('sine', 1320, 1320, 0.06, 0.12, 0.16); break;
    case 'back': tone('sine', 760, 430, 0, 0.09, 0.15); break;
    case 'tab': tone('sine', 1500, 1500, 0, 0.03, 0.1); break;
    case 'toggle': tone('triangle', 1000, 1000, 0, 0.03, 0.12); tone('triangle', 1300, 1300, 0.035, 0.04, 0.12); break;
    case 'error': tone('square', 220, 180, 0, 0.12, 0.08); break;
    case 'open': { const c = ac(), t = c.currentTime, n = noise(0.18), f = c.createBiquadFilter(), g = c.createGain();
      f.type = 'bandpass'; f.Q.value = 1.4; f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.16);
      env(g, t, 0.02, 0.12, 0.15); n.connect(f).connect(g).connect(master!); n.start(t); tone('sine', 660, 990, 0.02, 0.12, 0.08); break; }
    case 'plus': tone('sine', 1180, 1560, 0, 0.06, 0.14); break;
    case 'minus': tone('sine', 900, 640, 0, 0.06, 0.13); break;
    case 'slide': tone('sine', 1300, 1300, 0, 0.02, 0.06); break;
    case 'coin': tone('square', 1568, 1568, 0, 0.05, 0.06); tone('square', 2093, 2093, 0.05, 0.12, 0.06); break;
  }
}
/** 自動介面音效：延後一個事件循環播放；若這次操作已由程式播放專屬音效則略過（不會重複） */
export function uiAuto(kind: UiSfx = 'click') {
  const t0 = performance.now();
  setTimeout(() => { if (lastExplicit >= t0) return; sfxUi(kind); }, 0);
}

/** 頁面隱藏時暫停音效引擎（不再消耗音訊執行緒），回到前景再恢復 */
export function suspendAudio() { try { ctx?.suspend(); } catch { /* ignore */ } }
export function resumeAudio() { try { ctx?.resume(); } catch { /* ignore */ } }
