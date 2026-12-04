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
let volume = 0.5; let unlocked = false; let fadeId = 0;
function fade(a: HTMLAudioElement, to: number, ms: number, done?: () => void) {
  const id = ++fadeId; const from = a.volume, t0 = performance.now();
  const step = (t: number) => { if (id !== fadeId) return; const k = Math.min(1, (t - t0) / ms); a.volume = Math.max(0, Math.min(1, from + (to - from) * k)); if (k < 1) requestAnimationFrame(step); else done?.(); };
  requestAnimationFrame(step);
}
async function apply() {
  if (!unlocked) return;
  const t = want;
  if (t === cur && el && !el.paused) return;
  const old = el;
  if (old && cur !== t) { fade(old, 0, 350, () => old.pause()); }
  cur = t; el = null;
  if (!t || volume <= 0) return;
  try {
    const u = await load(t);
    if (want !== t) return;   // 載入期間已切換
    const a = new Audio(u); a.loop = true; a.volume = 0; a.preload = 'auto';
    el = a;
    if (!document.hidden) { await a.play(); fade(a, volume, 600); }
  } catch { /* 音樂載入或播放失敗不影響遊戲 */ }
}
export const bgm = {
  play(t: Track) { want = t; void apply(); },
  stop() { want = null; void apply(); },
  setVolume(v: number) { volume = v; if (el) { fadeId++; el.volume = v; if (v <= 0) el.pause(); else if (el.paused && !document.hidden) el.play().catch(() => { }); } else if (v > 0) void apply(); },
  /** 第一次觸控／點擊時呼叫（瀏覽器規定：使用者互動後才能播放聲音） */
  unlock() { if (unlocked) return; unlocked = true; void apply(); },
  /** 預先下載（例如進入練習場的讀取畫面時） */
  prefetch(t: Exclude<Track, null>) { load(t).catch(() => { }); },
};
document.addEventListener('visibilitychange', () => {
  if (!el) return;
  if (document.hidden) el.pause(); else if (volume > 0) el.play().catch(() => { });
});
