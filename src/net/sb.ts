// Supabase 用戶端（單例）：只使用《飛天高球》專屬專案的公開連線資訊
// - flowType: implicit：認證／重設信可在任何瀏覽器開啟（Gmail App 內建瀏覽器、PWA、其他裝置），不依賴原瀏覽器的 PKCE 驗證碼
// - 訪客 Session 另存備份（sg-guest-session）：登入其他帳號、點重設密碼連結後，登出時能找回原本的訪客 UID
// - 只有「確認本機沒有任何身分」時才建立新訪客；暫時網路錯誤、Session 更新失敗都不會覆蓋原有身分
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
const STORAGE_KEY = 'sg-auth';
const GUEST_KEY = 'sg-guest-session';
let client: SupabaseClient | null = null;

export const onlineConfigured = () => !!(URL_ && KEY && /^https:\/\//.test(URL_));
export const supabaseUrl = () => URL_ || '';
export const publishableKey = () => KEY || '';

const readStored = (k: string) => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : null; } catch { return null; } };
/** 目前儲存的 Session 若是訪客，複製一份備份（含 refresh token，與 SDK 本身的保存方式相同；不含密碼） */
export function backupGuestSession(s?: Session | null) {
  const cur = s ?? readStored(STORAGE_KEY);
  if (cur?.user?.is_anonymous && cur.refresh_token) { try { localStorage.setItem(GUEST_KEY, JSON.stringify({ access_token: cur.access_token, refresh_token: cur.refresh_token, uid: cur.user.id })); } catch { /* ignore */ } }
}
export const guestBackup = (): { access_token: string; refresh_token: string; uid: string } | null => readStored(GUEST_KEY);
export const hasStoredSession = () => !!readStored(STORAGE_KEY)?.refresh_token;

export function sb(): SupabaseClient | null {
  if (!onlineConfigured()) return null;
  if (!client) {
    backupGuestSession();   // 在 SDK 處理網址中的認證權杖（可能換成正式帳號）之前先備份訪客
    client = createClient(URL_!, KEY!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storageKey: STORAGE_KEY },
      realtime: { params: { eventsPerSecond: 5 } },
    });
    // 唯一的 Auth Listener：訪客 Token 更新時同步更新備份
    client.auth.onAuthStateChange((_e, s) => { if (s?.user?.is_anonymous) backupGuestSession(s); authListeners.forEach(f => { try { f(_e, s); } catch { /* ignore */ } }); });
  }
  return client;
}
type AuthFn = (event: string, s: Session | null) => void;
const authListeners = new Set<AuthFn>();
export function onAuthChange(fn: AuthFn) { authListeners.add(fn); return () => { authListeners.delete(fn); }; }

export class OfflineError extends Error { constructor() { super('網路未連線'); this.name = 'OfflineError'; } }

/** 取得有效 Session：優先恢復既有登入 → 找回訪客備份 → 最後才建立新訪客 */
export async function ensureSession(): Promise<Session> {
  const c = sb(); if (!c) throw new Error('NOT_CONFIGURED');
  const { data, error } = await c.auth.getSession();
  if (data.session) return data.session;
  // 有保存的 Session 但這次更新失敗（多半是網路）→ 不建立新訪客，避免覆蓋原有身分
  if (error || hasStoredSession()) {
    if (!navigator.onLine) throw new OfflineError();
    throw error || new Error('登入 Session 暫時無法更新，請稍後再試');
  }
  if (!navigator.onLine) throw new OfflineError();
  const restored = await restoreGuestSession();
  if (restored) return restored;
  const r = await c.auth.signInAnonymously();
  if (r.error || !r.data.session) throw r.error || new Error('訪客登入失敗');
  backupGuestSession(r.data.session);
  return r.data.session;
}
/** 用備份找回原本的訪客 UID（登出正式帳號後使用） */
export async function restoreGuestSession(): Promise<Session | null> {
  const c = sb(); const g = guestBackup(); if (!c || !g) return null;
  const r = await c.auth.setSession({ access_token: g.access_token, refresh_token: g.refresh_token });
  if (r.error || !r.data.session) {
    // 只有伺服器明確表示權杖無效時才放棄備份；網路錯誤保留備份下次再試
    if (r.error && (r.error as any).status && (r.error as any).status < 500) { try { localStorage.removeItem(GUEST_KEY); } catch { /* ignore */ } }
    return null;
  }
  return r.data.session;
}
export function clearGuestBackup() { try { localStorage.removeItem(GUEST_KEY); } catch { /* ignore */ } }
