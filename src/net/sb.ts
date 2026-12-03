// Supabase 用戶端（單例）：只使用《飛天高球》專屬專案的公開連線資訊
// 環境變數缺少時 sb() 回傳 null → 線上功能停用並顯示「設定未完成」，單人模式不受影響
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
let client: SupabaseClient | null = null;

export const onlineConfigured = () => !!(URL_ && KEY && /^https:\/\//.test(URL_));
export const supabaseUrl = () => URL_ || '';
export const publishableKey = () => KEY || '';

export function sb(): SupabaseClient | null {
  if (!onlineConfigured()) return null;
  client ??= createClient(URL_!, KEY!, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'sg-auth' },
    realtime: { params: { eventsPerSecond: 5 } },
  });
  return client;
}

/** 取得有效 Session；沒有就以訪客身分登入（每台裝置是獨立玩家，綁定 Email 後才能跨裝置） */
export async function ensureSession() {
  const c = sb(); if (!c) throw new Error('NOT_CONFIGURED');
  const { data } = await c.auth.getSession();
  if (data.session) return data.session;
  const r = await c.auth.signInAnonymously();
  if (r.error || !r.data.session) throw r.error || new Error('訪客登入失敗');
  return r.data.session;
}
export async function signOut() { await sb()?.auth.signOut(); }
/** 選配：把訪客帳號綁定 Email（之後可在其他裝置用 Email 登入同一個玩家） */
export async function bindEmail(email: string) {
  const c = sb(); if (!c) throw new Error('NOT_CONFIGURED');
  const { error } = await c.auth.updateUser({ email });
  if (error) throw error;
}
export function onAuthChange(fn: (uid: string | null) => void) {
  const c = sb(); if (!c) return () => {};
  const { data } = c.auth.onAuthStateChange((_e, s) => fn(s?.user?.id ?? null));
  return () => data.subscription.unsubscribe();
}
