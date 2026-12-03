// WebAudio 合成音效（暫用，正式音效見 docs/ART_REQUESTS.md）
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
export const vol = { sfx: 0.8 };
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
  const c = ac(), t = c.currentTime;
  freqs.forEach((fr, i) => {
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = fr;
    env(g, t + i * step, 0.005, peak, 0.6); o.connect(g).connect(master!); o.start(t + i * step); o.stop(t + i * step + 0.8);
  });
}
export function sfxTick(hi = false) {
  const c = ac(), t = c.currentTime, o = c.createOscillator(), g = c.createGain();
  o.type = 'square'; o.frequency.value = hi ? 1200 : 760; env(g, t, 0.001, 0.07, 0.04); o.connect(g).connect(master!); o.start(t); o.stop(t + 0.08);
}
export function sfxLand(soft: boolean) {
  const c = ac(), t = c.currentTime, n = noise(0.08), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'lowpass'; f.frequency.value = soft ? 500 : 1200; env(g, t, 0.002, soft ? 0.2 : 0.35, 0.07);
  n.connect(f).connect(g).connect(master!); n.start(t);
}
export function sfxSplash() {
  const c = ac(), t = c.currentTime, n = noise(0.7), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'lowpass'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.6);
  env(g, t, 0.01, 0.5, 0.6); n.connect(f).connect(g).connect(master!); n.start(t);
}
export function sfxCup() {
  const c = ac(), t = c.currentTime;
  [0, 0.09, 0.15].forEach((d, i) => { const o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = 520 - i * 60; env(g, t + d, 0.001, 0.25, 0.08); o.connect(g).connect(master!); o.start(t + d); o.stop(t + d + 0.15); });
  setTimeout(() => chime([784, 988, 1175, 1568], 0.09, 0.2), 250);
}
export function sfxCheer() {
  const c = ac(), t = c.currentTime, n = noise(1.6), f = c.createBiquadFilter(), g = c.createGain();
  f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.5; env(g, t, 0.15, 0.35, 1.3);
  n.connect(f).connect(g).connect(master!); n.start(t);
}

/** 頁面隱藏時暫停音效引擎（不再消耗音訊執行緒），回到前景再恢復 */
export function suspendAudio() { try { ctx?.suspend(); } catch { /* ignore */ } }
export function resumeAudio() { try { ctx?.resume(); } catch { /* ignore */ } }
