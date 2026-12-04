import { CHAR_BASE, PROG, acctNeed, newCharProg, sanitizeAllChars, titleForLevel, type AcctProg, type CharProg } from './data/progression';
// 本機存檔：IndexedDB（sg-local / kv）為主，localStorage 為後備
// - 每個身分一個存檔槽：'guest'（本裝置訪客）、'acct:<uid>'（正式帳號），不同 UID 分開保存、不自動合併
// - 事件驅動寫入：一般變更 600ms 防抖；交易、獎勵、結算 writeSave(s, true) 立即寫入；切到背景時強制寫入
// - meta：rev（最後一次與雲端同步的版本）、dirty（尚未上傳的本機變更）、updatedAt、uid
export interface SaveData {
  v: number; created: boolean; name: string; charId: string; caddieId: string;
  lineup: string[];   // 選角展示順位（最多 3 人；第一順位 = 目前使用球手）
  level: number; exp: number; coins: number; energy: number;
  items: Record<string, number>;
  stats: { rounds: number; holes: number; perfect: number; shots: number; holeInOne: number; best: Record<string, number>; longest: number; vs?: { win: number; lose: number; draw: number }; onlineVs?: { win: number; lose: number; draw: number } };
  settings: { quality: 'auto' | 'saver' | 'balanced' | 'high'; perfPanel: boolean; sfx: number; bgm: number; shortFx: boolean; haptics: boolean; showAim: boolean; easy: boolean; cpuLevel?: string };
  /** 預留：教學完成狀態、已解鎖球場、服裝、球桿（尚未開發的系統只保留欄位） */
  tutorial?: Record<string, boolean>; courses?: string[]; outfits?: string[]; clubs?: string[];
  /** V4.0 成長系統：level／exp 為帳號等級（1～1000）；十二名角色各自的等級、經驗、配點 */
  chars: Record<string, CharProg>;
  account: AcctProg;
  progVer: number;                                   // 1＝已完成 V4.0 遷移（只執行一次）
  legacyV3?: { level: number; exp: number; at: number };   // 遷移前的舊帳號等級（備份）
  practice?: { day: string; exp: number };            // 練習場每日經驗上限計數
  /** 擊球點（玩家自己改變前一直保留）、快速開始記憶的最後模式 */
  spin?: { x: number; y: number };
  lastMode?: { kind: 'practice' | 'solo' | 'cpu' | 'online'; level?: string; cpuId?: string };
}
export interface SaveMeta { slot: string; uid: string | null; rev: number; dirty: boolean; updatedAt: number; syncedAt: number }
const LEGACY_KEY = 'skygolf_save';
const SLOT_KEY = 'sg-slot';

export const defaultSave = (): SaveData => ({
  v: 2, created: false, name: '飛天球手', charId: 'haneu', caddieId: 'coco', lineup: ['haneu'], level: 1, exp: 0, coins: 1000, energy: 100,
  items: { acc: 3, feather: 3, drink: 2 },
  stats: { rounds: 0, holes: 0, perfect: 0, shots: 0, holeInOne: 0, best: {}, longest: 0 },
  settings: { quality: 'auto', perfPanel: false, sfx: 0.8, bgm: 0.5, shortFx: false, haptics: true, showAim: true, easy: false },
  tutorial: {}, courses: ['bihai'],
  chars: Object.fromEntries(Object.keys(CHAR_BASE).map(id => [id, newCharProg()])),
  account: { title: titleForLevel(1), ach: [] }, progVer: 1,
  lastMode: { kind: 'practice' },                    // 第一次登入：快速開始預設為練習場
});

/** 任何來源（舊版、雲端、匯入）的資料都經過這裡補齊欄位與修正型別 */
export function normalizeSave(d: any): SaveData {
  const base = defaultSave();
  if (!d || typeof d !== 'object') return base;
  const out: SaveData = { ...base, ...d, items: { ...base.items, ...d.items }, stats: { ...base.stats, ...d.stats }, settings: { ...base.settings, ...d.settings } };
  const qmap: Record<string, SaveData['settings']['quality']> = { low: 'saver', mid: 'balanced' };
  out.settings.quality = qmap[out.settings.quality as string] || out.settings.quality;
  if (!['auto', 'saver', 'balanced', 'high'].includes(out.settings.quality)) out.settings.quality = 'auto';
  if (typeof out.settings.bgm !== 'number') out.settings.bgm = 0.5;
  const alias: Record<string, string> = { seina: 'sena', charlene: 'shalin' };
  out.charId = alias[out.charId] || out.charId;
  out.lineup = (Array.isArray(d.lineup) ? d.lineup : [out.charId]).map((x: string) => alias[x] || x).filter((x: string, i: number, a: string[]) => a.indexOf(x) === i).slice(0, 3);
  if (out.lineup[0] !== out.charId) out.lineup = [out.charId, ...out.lineup.filter(x => x !== out.charId)].slice(0, 3);
  out.coins = Math.max(0, Math.floor(+out.coins || 0)); out.level = Math.min(PROG.acctMaxLevel, Math.max(1, Math.floor(+out.level || 1))); out.exp = Math.max(0, Math.floor(+out.exp || 0));
  // V4.0 遷移（只執行一次）：舊帳號等級保留為帳號等級、經驗截至下一級門檻以內；十二名角色建立 Lv.1 養成資料（能力改用 22 點內定能力）
  if (d.progVer !== 1) {
    out.legacyV3 = { level: out.level, exp: out.exp, at: Date.now() };
    out.progVer = 1;
  }
  const chars = sanitizeAllChars(d.chars);
  for (const id of Object.keys(CHAR_BASE)) chars[id] ??= newCharProg();
  out.chars = chars;
  if (out.exp >= acctNeed(out.level)) out.exp = out.level >= PROG.acctMaxLevel ? 0 : acctNeed(out.level) - 1;
  out.account = { title: titleForLevel(out.level), ach: Array.isArray(d.account?.ach) ? d.account.ach.filter((x: any) => typeof x === 'string') : [] };
  if (d.spin && Number.isFinite(d.spin.x) && Number.isFinite(d.spin.y)) { const r = Math.hypot(d.spin.x, d.spin.y); out.spin = r > 1 ? { x: d.spin.x / r, y: d.spin.y / r } : { x: d.spin.x, y: d.spin.y }; } else delete out.spin;
  if (!out.lastMode || !['practice', 'solo', 'cpu', 'online'].includes(out.lastMode.kind)) out.lastMode = { kind: 'practice' };
  out.v = 3;
  return out;
}

// ---------- IndexedDB ----------
const DB = 'sg-local', VER = 1;
let dbp: Promise<IDBDatabase | null> | null = null;
function db() {
  return dbp ??= new Promise(res => {
    try {
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); if (!d.objectStoreNames.contains('history')) d.createObjectStore('history', { keyPath: 'matchId' }); };
      r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
    } catch { res(null); }
  });
}
async function idbGet<T>(k: string): Promise<T | undefined> {
  const d = await db(); if (!d) return undefined;
  return new Promise(res => { try { const q = d.transaction('kv', 'readonly').objectStore('kv').get(k); q.onsuccess = () => res(q.result as T); q.onerror = () => res(undefined); } catch { res(undefined); } });
}
async function idbSet(k: string, v: unknown): Promise<boolean> {
  const d = await db(); if (!d) return false;
  return new Promise(res => { try { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(true); t.onerror = () => res(false); } catch { res(false); } });
}
const lsGet = (k: string) => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : undefined; } catch { return undefined; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

interface Rec { data: SaveData; meta: SaveMeta }
const recKey = (slot: string) => 'save:' + slot;

/** 目前作用中的存檔槽 */
export const store = {
  slot: 'guest', meta: null as SaveMeta | null, data: null as SaveData | null,
  status: 'idle' as 'idle' | 'saving' | 'saved' | 'error', lastSavedAt: 0, idbOk: true,
  listeners: new Set<() => void>(),
};
const emit = () => store.listeners.forEach(f => { try { f(); } catch { /* ignore */ } });

async function readRec(slot: string): Promise<Rec | undefined> {
  const r = await idbGet<Rec>(recKey(slot));
  if (r?.data) return r;
  const l = lsGet('sg-' + recKey(slot)) as Rec | undefined;   // IndexedDB 不可用時的後備
  return l?.data ? l : undefined;
}
async function writeRec(slot: string, rec: Rec) {
  const ok = await idbSet(recKey(slot), rec);
  store.idbOk = ok;
  if (!ok) lsSet('sg-' + recKey(slot), rec);
  return ok || lsGet('sg-' + recKey(slot)) !== undefined;
}

/** 開機：讀取作用中的存檔槽；第一次使用新版時把舊版 localStorage 存檔搬到訪客槽 */
export async function initSaves(): Promise<SaveData> {
  let slot = 'guest';
  try { slot = localStorage.getItem(SLOT_KEY) || 'guest'; } catch { /* ignore */ }
  let rec = await readRec(slot);
  if (!rec && slot !== 'guest') { slot = 'guest'; rec = await readRec(slot); }
  if (!rec) {
    slot = 'guest';
    const legacy = lsGet(LEGACY_KEY);
    rec = { data: normalizeSave(legacy), meta: { slot, uid: null, rev: 0, dirty: !!legacy, updatedAt: Date.now(), syncedAt: 0 } };
    if (legacy) await writeRec(slot, rec);
  }
  // V4.0 遷移前備份舊資料（每個存檔槽只備份一次）
  if ((rec.data as any)?.progVer !== 1 && !(await idbGet('backup-v3:' + slot))) await idbSet('backup-v3:' + slot, rec.data);
  rec.data = normalizeSave(rec.data);
  store.slot = slot; store.meta = rec.meta; store.data = rec.data;
  return rec.data;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: Promise<void> | null = null;
/** 寫入目前存檔（immediate：交易、獎勵、結算立即寫入；其餘防抖） */
export function writeSave(s: SaveData, immediate = false) {
  if (!store.meta) return;
  store.data = s; store.meta.dirty = true; store.meta.updatedAt = Date.now();
  if (timer) clearTimeout(timer);
  if (immediate) { void flushSave(); return; }
  timer = setTimeout(() => { timer = null; void flushSave(); }, 600);
}
export async function flushSave() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!store.meta || !store.data) return;
  const rec: Rec = { data: store.data, meta: { ...store.meta } };
  store.status = 'saving'; emit();
  pending = (async () => {
    const ok = await writeRec(store.slot, rec);
    store.status = ok ? 'saved' : 'error'; if (ok) store.lastSavedAt = Date.now(); emit();
  })();
  await pending;
}
/** 雲端同步成功後更新同步版本（不改動遊戲資料） */
export async function markSynced(rev: number, data?: SaveData) {
  if (!store.meta) return;
  if (data) { const settings = store.data?.settings; store.data = normalizeSave({ ...data, settings: settings || data.settings }); }
  store.meta.rev = rev; store.meta.dirty = false; store.meta.syncedAt = Date.now();
  await flushSave();
}
/** 切換存檔槽（訪客 ↔ 正式帳號）。切換前會先寫入目前存檔 */
export async function switchSlot(slot: string, uid: string | null, fallback?: () => SaveData): Promise<SaveData> {
  await flushSave();
  let rec = await readRec(slot);
  if (!rec) { rec = { data: normalizeSave(fallback ? fallback() : defaultSave()), meta: { slot, uid, rev: 0, dirty: false, updatedAt: Date.now(), syncedAt: 0 } }; await writeRec(slot, rec); }
  rec.data = normalizeSave(rec.data);
  if (uid) rec.meta.uid = uid;
  store.slot = slot; store.meta = rec.meta; store.data = rec.data;
  try { localStorage.setItem(SLOT_KEY, slot); } catch { /* ignore */ }
  emit();
  return rec.data;
}
/** 訪客升級為正式帳號：同一個 UID，把訪客槽整份移到帳號槽（訪客槽清空，日後登出會是新的訪客） */
export async function promoteGuestSlot(uid: string): Promise<SaveData> {
  await flushSave();
  const g = await readRec('guest');
  const data = normalizeSave(g?.data || store.data);
  const meta: SaveMeta = { slot: 'acct:' + uid, uid, rev: g?.meta.rev || 0, dirty: true, updatedAt: Date.now(), syncedAt: g?.meta.syncedAt || 0 };
  await writeRec(meta.slot, { data, meta });
  await writeRec('guest', { data: defaultSave(), meta: { slot: 'guest', uid: null, rev: 0, dirty: false, updatedAt: Date.now(), syncedAt: 0 } });
  return switchSlot(meta.slot, uid);
}
/** 衝突時保留本機版本備份（不刪除、不合併） */
export async function backupConflict(reason: string) {
  if (!store.data) return;
  await idbSet(`conflict:${store.slot}:${Date.now()}`, { reason, data: store.data, meta: store.meta });
}
export async function bindGuestUid(uid: string) {
  if (store.slot === 'guest' && store.meta && store.meta.uid !== uid) {
    // 訪客槽第一次取得雲端身分，或訪客身分遺失後換成新的匿名 UID：本機進度保留在訪客槽
    store.meta.uid = uid; await flushSave();
  }
}
export async function resetGuestSlot() {
  await writeRec('guest', { data: defaultSave(), meta: { slot: 'guest', uid: null, rev: 0, dirty: false, updatedAt: Date.now(), syncedAt: 0 } });
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
  return switchSlot('guest', null);
}
export const deviceId = (() => { try { let d = localStorage.getItem('sg-device'); if (!d) { d = crypto.randomUUID(); localStorage.setItem('sg-device', d); } return d; } catch { return 'unknown'; } })();

/** 帳號升級所需經驗（V4.0：帳號 Lv.1～1000） */
export const expToNext = (lv: number) => acctNeed(lv);
export const TITLES = ['新手球員', '見習球手', '業餘球手', '進階球手', '精英球手', '職業球手', '大師球手', '傳奇球手', '飛天球王'];
export const titleFor = (lv: number) => titleForLevel(lv);
