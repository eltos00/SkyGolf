// 本機資料（IndexedDB：sg-local）：重連資訊、已完成的線上比賽歷史快照
// 本機資料只作為紀錄與重連用，不會覆蓋伺服器上的正式比賽結果
const DB = 'sg-local', VER = 1;
let dbp: Promise<IDBDatabase> | null = null;
function db() {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); if (!d.objectStoreNames.contains('history')) d.createObjectStore('history', { keyPath: 'matchId' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const d = await db();
    return await new Promise<T>((res, rej) => { const q = fn(d.transaction(store, mode).objectStore(store)); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  } catch { return undefined; }   // 隱私模式等無法使用 IndexedDB 時直接略過
}
export const local = {
  get: <T>(k: string) => tx<T>('kv', 'readonly', s => s.get(k) as IDBRequest<T>),
  set: (k: string, v: unknown) => tx('kv', 'readwrite', s => s.put(v, k)),
  del: (k: string) => tx('kv', 'readwrite', s => s.delete(k)),
  addHistory: (h: { matchId: string; at: string; [k: string]: unknown }) => tx('history', 'readwrite', s => s.put(h)),
  history: () => tx<any[]>('history', 'readonly', s => s.getAll() as IDBRequest<any[]>),
};
