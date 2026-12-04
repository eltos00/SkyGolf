// 服務狀態（各自獨立判斷，單一服務異常不影響其他功能）
// auth：帳號驗證　mail：電子信箱寄送　cloud：雲端存檔　rooms：多人房間　realtime：即時對戰　local：本機存檔
export type ServiceId = 'auth' | 'mail' | 'cloud' | 'rooms' | 'realtime' | 'local';
export type ServiceState = 'unknown' | 'ok' | 'offline' | 'down' | 'maintenance' | 'limited';
export const SERVICE_NAME: Record<ServiceId, string> = { auth: '帳號驗證', mail: '信箱寄送', cloud: '雲端存檔', rooms: '多人房間', realtime: '即時對戰', local: '本機存檔' };
export const STATE_NAME: Record<ServiceState, string> = { unknown: '未檢查', ok: '正常', offline: '離線', down: '暫時無法連線', maintenance: '維護中', limited: '受限' };
type Entry = { state: ServiceState; msg: string; at: number };
const table = Object.fromEntries((Object.keys(SERVICE_NAME) as ServiceId[]).map(k => [k, { state: 'unknown', msg: '', at: 0 }])) as Record<ServiceId, Entry>;
const subs = new Set<() => void>();
export const services = {
  get: (id: ServiceId) => table[id],
  all: () => table,
  set(id: ServiceId, state: ServiceState, msg = '') {
    const e = table[id]; if (e.state === state && e.msg === msg) return;
    table[id] = { state, msg, at: Date.now() }; subs.forEach(f => { try { f(); } catch { /* ignore */ } });
  },
  /** 管理者維護開關：網址 ?maint=rooms,mail（只影響指定服務） */
  maintenance: new Set((new URLSearchParams(location.search).get('maint') || '').split(',').filter(Boolean)) as Set<string>,
  on(fn: () => void) { subs.add(fn); return () => subs.delete(fn); },
};
for (const m of services.maintenance) if (m in table) table[m as ServiceId] = { state: 'maintenance', msg: '維護中', at: Date.now() };
addEventListener('offline', () => (['auth', 'cloud', 'rooms', 'realtime', 'mail'] as ServiceId[]).forEach(k => services.get(k).state !== 'maintenance' && services.set(k, 'offline', '網路未連線')));
addEventListener('online', () => (['auth', 'cloud', 'rooms', 'realtime', 'mail'] as ServiceId[]).forEach(k => services.get(k).state === 'offline' && services.set(k, 'unknown')));
