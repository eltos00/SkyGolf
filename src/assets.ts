// 統一資源管理器（Asset Manager）
// - 圖片快取＋Promise 請求去重：同一張圖不因不同元件使用而重複下載、解碼
// - 引用計數＋場景分組：離開場景時 release(group)，計數歸零的圖片進入 LRU，超過記憶體預算才真正丟棄
// - 解析度分級：依 public/data/asset_manifest.json（由 npm run assets:optimize 產生）挑選手機版本
// - Babylon 貼圖共用：同一場景內同一路徑只建立一個 Texture 包裝（GPU 貼圖由引擎依網址共用）
import type { Scene, Texture } from '@babylonjs/core';

type Tier = 'full' | 'mobile';
interface Entry { url: string; img: HTMLImageElement | null; p: Promise<HTMLImageElement>; refs: number; groups: Set<string>; bytes: number; last: number }

class AssetManager {
  private cache = new Map<string, Entry>();
  private manifest: { build: string; variants: Record<string, Record<string, string>> } | null = null;
  private manifestP: Promise<void> | null = null;
  tier: Tier = 'full';
  /** 解碼後點陣圖的記憶體預算（RGBA 估算）；只淘汰沒有引用的圖片 */
  budgetBytes = 160 * 1048576;
  stats = { requests: 0, deduped: 0, evicted: 0 };

  init() {
    return this.manifestP ??= fetch('data/asset_manifest.json').then(r => r.ok ? r.json() : null).then(m => { this.manifest = m; }).catch(() => { this.manifest = null; });
  }
  get build() { return this.manifest?.build || 'dev'; }
  /** 依目前等級回傳實際要載入的路徑（例如手機版球場圖集 atlas@1k.webp） */
  resolve(url: string) {
    if (this.tier === 'mobile') { const v = this.manifest?.variants[url]; if (v?.['1k']) return v['1k']; }
    return url;
  }
  /** 載入圖片（去重）並登記到群組 */
  load(url: string, group = 'shared'): Promise<HTMLImageElement> {
    const u = this.resolve(url);
    this.stats.requests++;
    let e = this.cache.get(u);
    if (e) { this.stats.deduped++; if (!e.groups.has(group)) { e.groups.add(group); e.refs++; } e.last = performance.now(); return e.p; }
    // crossOrigin 與 Babylon 貼圖載入一致，瀏覽器才能共用同一份快取（否則同一張圖會被下載兩次）
    const img = new Image(); img.decoding = 'async'; img.crossOrigin = 'anonymous';
    const entry: Entry = { url: u, img: null, refs: 1, groups: new Set([group]), bytes: 0, last: performance.now(), p: null as any };
    entry.p = new Promise<HTMLImageElement>((res, rej) => {
      img.onload = () => { entry.img = img; entry.bytes = img.naturalWidth * img.naturalHeight * 4; res(img); this.trim(); };
      img.onerror = () => { this.cache.delete(u); rej(new Error('圖片載入失敗：' + u)); };
    });
    img.src = u;
    this.cache.set(u, entry);
    return entry.p;
  }
  /** 已解碼完成的圖片（給 Babylon 直接建立貼圖，避免再解碼一次） */
  cached(url: string) { const e = this.cache.get(this.resolve(url)); return e?.img || null; }
  /** 預載一組資源，回報進度；單張失敗不中斷整組 */
  async preload(urls: string[], group: string, onProgress?: (done: number, total: number) => void) {
    let done = 0;
    await Promise.all(urls.map(u => this.load(u, group).catch(() => null).finally(() => onProgress?.(++done, urls.length))));
  }
  /** 離開場景：釋放該群組的引用（圖片留在 LRU，超過預算時才丟棄） */
  release(group: string) {
    for (const e of this.cache.values()) if (e.groups.delete(group)) e.refs--;
    this.trim();
  }
  private trim() {
    let total = 0; for (const e of this.cache.values()) total += e.bytes;
    if (total <= this.budgetBytes) return;
    const idle = [...this.cache.values()].filter(e => e.refs <= 0 && e.img).sort((a, b) => a.last - b.last);
    for (const e of idle) {
      if (total <= this.budgetBytes) break;
      total -= e.bytes; e.img!.src = ''; this.cache.delete(e.url); this.stats.evicted++;
    }
  }
  usage() {
    let bytes = 0, live = 0; for (const e of this.cache.values()) { bytes += e.bytes; if (e.refs > 0) live++; }
    return { images: this.cache.size, live, decodedMB: +(bytes / 1048576).toFixed(1), ...this.stats };
  }

  // ---------- Babylon 貼圖 ----------
  private texCache = new WeakMap<Scene, Map<string, Texture>>();
  /** 同一場景、同一路徑與參數只建立一次 Texture；場景 dispose 時一併釋放 */
  texture(scene: Scene, url: string, make: (resolvedUrl: string) => Texture, key = '') {
    let m = this.texCache.get(scene);
    if (!m) { m = new Map(); this.texCache.set(scene, m); scene.onDisposeObservable.addOnce(() => { m!.forEach(t => t.dispose()); m!.clear(); }); }
    const k = this.resolve(url) + '|' + key;
    let t = m.get(k);
    if (!t || (t as any)._isDisposed) { t = make(this.resolve(url)); m.set(k, t); }
    return t;
  }
}

export const assets = new AssetManager();
