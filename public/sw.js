// 《飛天高球》Service Worker：版本化快取＋按需快取
// - 版本號來自註冊網址 sw.js?v=<美術清單雜湊>：美術或程式更新 → 新快取，舊快取在啟用時清除（新舊版本隔離）
// - 安裝時只預快取核心小檔，不預先下載整個遊戲的大型美術
// - 圖片／球場資源：第一次使用時才快取（cache-first），容量上限 400 筆，超過刪除最舊
// - HTML 與資料 JSON：網路優先（離線才用快取），避免看到舊版
// - 新版本不在對戰／擊球途中強制接管：等頁面通知「目前空閒」才 skipWaiting
const V = new URL(self.location).searchParams.get('v') || 'dev';
const CORE = `skygolf-core-${V}`, ART = `skygolf-art-${V}`;
const ART_MAX = 400;
const CORE_FILES = ['./', 'index.html', 'manifest.webmanifest', 'data/asset_manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CORE).then(c => c.addAll(CORE_FILES)).catch(() => null));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('skygolf-') && k !== CORE && k !== ART) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - ART_MAX; i++) await cache.delete(keys[i]);
}
async function cacheFirst(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') { c.put(req, res.clone()); if (name === ART) trim(c); }
  return res;
}
async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') (await caches.open(CORE)).put(req, res.clone());
    return res;
  } catch {
    return (await caches.match(req)) || Response.error();
  }
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (req.mode === 'navigate' || /\.(html|json|webmanifest)$/.test(p)) { e.respondWith(networkFirst(req)); return; }
  if (/\/assets\/[^/]+-[\w-]{6,}\.(js|css)$/.test(p)) { e.respondWith(cacheFirst(req, CORE)); return; }   // 內容雜湊檔名
  if (/\.(webp|png|jpe?g|gif|mp3|ogg|m4a|wav|woff2)$/.test(p)) { e.respondWith(cacheFirst(req, ART)); return; }
});
