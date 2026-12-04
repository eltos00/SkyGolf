// 背景音樂：大廳 hall、練習場（碧海晴灣）bay，循環播放
// - 以 fetch 下載整個檔案再交給 <audio>（避免 Service Worker 對媒體 Range 請求的快取問題，也能被離線快取）
// - Opus（體積小）優先，不支援時改用 AAC（iOS Safari）
// - 切換曲目淡入淡出；頁面切到背景時暫停，回到前景續播；第一次觸控後才開始（瀏覽器自動播放限制）
type Track = 'hall' | 'bay' | null;
const canOpus = (() => { try { return new Audio().canPlayType('audio/ogg; codecs="opus"') !== ''; } catch { return false; } })();
const src = (t: Exclude<Track, null>) => `audio/${t}.${canOpus ? 'opus.ogg' : 'm4a'}`;
const urls = new Map<string, Promise<string>>();
const load = (t: Exclude<Track, null>) => {
  if (!urls.has(t)) urls.set(t, fetch(src(t)).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); }).then(b => URL.createObjectURL(b)).catch(e => { urls.delete(t); throw e; }));
  return urls.get(t)!;
};

let el: HTMLAudioElement | null = null; let cur: Track = null; let want: Track = null;
let volume = 0.5; let unlocked = false; let gen = 0;
/** 所有建立過、還沒停止的播放器：切換曲目時全部淡出停止，避免舊曲（例如大廳音樂）在遊戲中繼續播放 */
const live = new Set<HTMLAudioElement>();
// 每個播放器各自的淡入淡出序號：新曲淡入不會中斷舊曲的淡出（舊版共用序號，舊曲淡出被取消後就停不下來）
const fades = new WeakMap<HTMLAudioElement, number>();
function fade(a: HTMLAudioElement, to: number, ms: number, done?: () => void) {
  const id = (fades.get(a) || 0) + 1; fades.set(a, id);
  const from = a.volume, t0 = performance.now();
  const step = (t: number) => { if (fades.get(a) !== id) return; const k = Math.min(1, (t - t0) / ms); a.volume = Math.max(0, Math.min(1, from + (to - from) * k)); if (k < 1) requestAnimationFrame(step); else done?.(); };
  requestAnimationFrame(step);
}
function retire(a: HTMLAudioElement) {
  const stop = () => { fades.set(a, (fades.get(a) || 0) + 1); a.pause(); live.delete(a); };
  if (document.hidden || a.paused) stop(); else fade(a, 0, 350, stop);   // 背景分頁不跑動畫：直接停止
}
async function apply() {
  if (!unlocked) return;
  const t = want;
  if (t === cur && el) { if (el.paused && !document.hidden && volume > 0) el.play().catch(() => { }); return; }
  const g = ++gen;                                     // 載入期間又切換 → 舊的載入結果作廢，不會同時出現兩個播放器
  for (const a of [...live]) retire(a);
  cur = t; el = null;
  if (!t || volume <= 0) return;
  try {
    const u = await load(t);
    if (g !== gen) return;
    const a = new Audio(u); a.loop = true; a.volume = 0; a.preload = 'auto';
    el = a; live.add(a);
    if (!document.hidden) { await a.play(); if (el === a) fade(a, volume, 600); }
  } catch { /* 音樂載入或播放失敗不影響遊戲 */ }
}
export const bgm = {
  play(t: Track) { want = t; void apply(); },
  stop() { want = null; void apply(); },
  setVolume(v: number) { volume = v; if (el) { fades.set(el, (fades.get(el) || 0) + 1); el.volume = v; if (v <= 0) el.pause(); else if (el.paused && !document.hidden) el.play().catch(() => { }); } else if (v > 0) void apply(); },
  /** 第一次觸控／點擊時呼叫（瀏覽器規定：使用者互動後才能播放聲音） */
  unlock() { if (unlocked) return; unlocked = true; void apply(); },
  /** 預先下載（例如進入練習場的讀取畫面時） */
  prefetch(t: Exclude<Track, null>) { load(t).catch(() => { }); },
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { for (const a of live) a.pause(); for (const a of [...live]) if (a !== el) retire(a); return; }
  if (el && volume > 0) el.play().catch(() => { });
});
