import { applyMatchExp, type GrantResult } from '../data/progression';
// 帳號服務：訪客自動建立／恢復、訪客升級正式帳號（同一個 UID）、密碼登入、忘記密碼、登出回到訪客、雲端存檔同步
// 原則：
// - 玩家不需要註冊即可遊玩；只有確認沒有任何身分時才建立新訪客
// - 綁定信箱一律用 updateUser 升級原本的匿名使用者（不使用 signUp 另建 UID）
// - 只有 Supabase 正式驗證成功後才顯示「已認證」；前端從不自行設定認證狀態
// - 密碼只存在記憶體中（等待信箱認證完成後設定），不寫入任何儲存空間或日誌
import type { Session, User } from '@supabase/supabase-js';
import { sb, ensureSession, backupGuestSession, restoreGuestSession, OfflineError, onAuthChange, onlineConfigured } from './sb';
import { call } from './api';
import { services } from './services';
import { store, switchSlot, promoteGuestSlot, markSynced, backupConflict, bindGuestUid, flushSave, writeSave, deviceId, normalizeSave, type SaveData } from '../save';

export type Kind = 'none' | 'guest' | 'account';
export interface AccountState { kind: Kind; uid: string | null; email: string | null; pendingEmail: string | null; nickname: string; lastSync: number; syncState: 'idle' | 'syncing' | 'ok' | 'error' | 'conflict' | 'offline' }
export type Notice = { type: 'recovery' | 'bind-done' | 'email-changed' | 'link-error' | 'signed-in'; msg: string };

export const acct: AccountState = { kind: 'none', uid: null, email: null, pendingEmail: null, nickname: '', lastSync: 0, syncState: 'idle' };
const subs = new Set<() => void>();
export const onAccount = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
const emit = () => subs.forEach(f => { try { f(); } catch { /* ignore */ } });

/** 主程式提供：目前存檔、存檔被替換時重新整理畫面、身分改變時關閉線上房間 */
export const hooks = { onSaveReplaced: (_s: SaveData) => { }, onIdentityChange: () => { }, toast: (_m: string) => { } };

let pendingPassword: string | null = null;   // 只在記憶體中
const BIND_KEY = 'sg-bind';
const readBind = (): { email: string; uid: string; at: number } | null => { try { return JSON.parse(localStorage.getItem(BIND_KEY) || 'null'); } catch { return null; } };
const siteUrl = () => location.origin + location.pathname;

// ---------- 錯誤訊息（依實際錯誤，不一律顯示「伺服器未開放」）----------
export function authErr(e: any): string {
  if (!e) return '未知錯誤';
  if (e instanceof OfflineError || !navigator.onLine) return '網路未連線';
  const code = e.code || e.error_code || '', st = e.status || 0, m = String(e.message || '');
  const map: Record<string, string> = {
    invalid_credentials: '電子信箱或密碼錯誤', email_not_confirmed: '電子信箱尚未認證，請先完成信箱認證',
    otp_expired: '認證連結已過期或已使用，請重新申請', over_email_send_rate_limit: '寄信額度已達上限（目前每小時最多 2 封），請稍後再試',
    email_address_not_authorized: '寄信服務尚未開放此收件地址（目前使用 Supabase 預設寄信服務，只能寄給開發團隊信箱）',
    email_exists: '此電子信箱已註冊，請改用「登入既有帳號」', user_already_exists: '此電子信箱已註冊，請改用「登入既有帳號」',
    weak_password: '密碼強度不足（至少 8 個字元）', same_password: '新密碼不能與目前密碼相同',
    session_not_found: '登入 Session 已失效，請重新登入', refresh_token_not_found: '登入 Session 已失效，請重新登入',
    reauthentication_needed: '為了安全，請重新登入後再修改密碼', over_request_rate_limit: '操作太頻繁，請稍後再試',
    email_address_invalid: '電子信箱格式不正確', validation_failed: '輸入資料格式不正確', anonymous_provider_disabled: '伺服器尚未開放訪客登入',
  };
  if (map[code]) return map[code];
  if (/not authorized/i.test(m)) return map.email_address_not_authorized;
  if (/rate limit/i.test(m) || st === 429) return map.over_email_send_rate_limit;
  if (/invalid login/i.test(m)) return map.invalid_credentials;
  if (/already (been )?registered|already exists/i.test(m)) return map.email_exists;
  if (/fetch|network|Failed to fetch/i.test(m) || st === 0 && e.name === 'AuthRetryableFetchError') return 'Supabase 服務暫時無法連線，請稍後再試';
  if (st >= 500) return 'Supabase 服務暫時無法連線，請稍後再試';
  return m || '操作失敗';
}
const mailErr = (e: any) => { const c = e?.code || ''; if (c === 'over_email_send_rate_limit' || e?.status === 429) services.set('mail', 'limited', '寄信額度已達上限'); else if (c === 'email_address_not_authorized' || /not authorized/i.test(e?.message || '')) services.set('mail', 'limited', '只開放開發團隊信箱'); };

function apply(s: Session | null) {
  const u: User | undefined = s?.user;
  acct.uid = u?.id ?? null;
  acct.kind = !u ? 'none' : u.is_anonymous ? 'guest' : 'account';
  acct.email = u?.email || null;
  acct.pendingEmail = (u as any)?.new_email || readBind()?.email || null;
  if (acct.kind === 'account') acct.pendingEmail = (u as any)?.new_email || null;
  emit();
}

// ---------- 開機 ----------
/** 處理網址中的認證回呼（在遊戲路由之前），恢復或建立身分，切換到對應的存檔槽 */
export async function bootAuth(): Promise<Notice | null> {
  if (!onlineConfigured()) { services.set('auth', 'down', '伺服器設定未完成'); return null; }
  const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.replace(/^#/, ''));
  const flow = q.get('auth'); const type = h.get('type');
  let notice: Notice | null = null;
  if (h.get('error') || h.get('error_code')) {
    const code = h.get('error_code') || h.get('error') || '';
    notice = { type: 'link-error', msg: code === 'otp_expired' ? '連結已過期或已使用，請重新申請' : decodeURIComponent((h.get('error_description') || '連結無效').replace(/\+/g, ' ')) };
    cleanUrl();
  }
  const c = sb()!;
  onAuthChange((ev, s) => { apply(s); if (ev === 'PASSWORD_RECOVERY') recoveryMode = true; });
  let session: Session | null = null;
  try { session = (await c.auth.getSession()).data.session; } catch { /* 網路錯誤：保留原有身分 */ }
  if (h.get('access_token')) cleanUrl();
  if (flow) cleanUrl();
  if (session) {
    if (type === 'recovery' || flow === 'recovery') { recoveryMode = true; notice = { type: 'recovery', msg: '請設定新密碼' }; }
    else if (!session.user.is_anonymous && (flow === 'bind' || type === 'email_change' || type === 'signup')) notice = { type: 'bind-done', msg: '電子信箱認證成功' };
    else if (flow === 'email') notice = { type: 'email-changed', msg: '電子信箱已更新' };
  }
  if (!session) {
    try { session = await ensureSession(); services.set('auth', 'ok'); }
    catch (e) { services.set('auth', e instanceof OfflineError ? 'offline' : 'down', authErr(e)); }   // 離線：使用本機訪客資料遊玩
  } else services.set('auth', 'ok');
  apply(session);
  await adoptSlotFor(session);
  if (acct.kind === 'account') {
    const b = readBind();
    if (b && b.uid === acct.uid) await finishBind();
    void sync('boot');
  }
  return notice;
}
export let recoveryMode = false;
function cleanUrl() { try { history.replaceState(null, '', location.pathname + location.search.replace(/([?&])auth=[^&]*&?/, '$1').replace(/[?&]$/, '')); } catch { /* ignore */ } }

/** 依目前身分切換存檔槽：訪客→guest；正式帳號→acct:<uid> */
async function adoptSlotFor(s: Session | null) {
  if (!s) return;
  const u = s.user;
  if (u.is_anonymous) {
    if (store.slot !== 'guest') hooks.onSaveReplaced(await switchSlot('guest', u.id));
    await bindGuestUid(u.id);
    return;
  }
  const slot = 'acct:' + u.id;
  if (store.slot === slot) return;
  // 同一台裝置的訪客剛在本瀏覽器完成升級（UID 相同）→ 整份訪客進度移入帳號槽
  if (store.slot === 'guest' && store.meta?.uid === u.id) { hooks.onSaveReplaced(await promoteGuestSlot(u.id)); return; }
  hooks.onSaveReplaced(await switchSlot(slot, u.id, () => ({ ...normalizeSave(null), created: false })));
}

// ---------- 雲端存檔 ----------
let syncing: Promise<void> | null = null; let lastSyncAt = 0;
/** 事件驅動同步（登入、結算、獎勵、返回大廳、切到背景）。只同步正式帳號；訪客在綁定信箱時上傳一次 */
export function sync(reason: string, force = false): Promise<void> {
  if (syncing) return syncing;
  if (!force && acct.kind !== 'account') return Promise.resolve();
  if (!force && reason === 'lobby' && Date.now() - lastSyncAt < 20000 && !store.meta?.dirty) return Promise.resolve();
  if (!navigator.onLine) { acct.syncState = 'offline'; services.set('cloud', 'offline'); emit(); return Promise.resolve(); }
  acct.syncState = 'syncing'; emit();
  syncing = (async () => {
    try {
      await flushSave();
      const meta = store.meta!;
      if (meta.dirty || meta.rev === 0) {
        const payload = { ...store.data! } as any; delete payload.settings;
        const r = await call<any>('sg-save', { action: 'push', baseRev: meta.rev, data: payload, txId: crypto.randomUUID(), deviceId }, { timeoutMs: 12000 });
        if (!r.ok) { acct.syncState = 'error'; services.set('cloud', r.error.kind === 'NETWORK' ? 'offline' : 'down', r.error.message); return; }
        if (r.data.state === 'ok') { await markSynced(r.data.rev); acct.syncState = 'ok'; }
        else if (r.data.state === 'conflict') {
          if (r.data.data) {
            // 雲端版本較新（例如另一台裝置剛玩過）→ 以雲端為準，本機版本另存備份，不讓舊裝置覆蓋新進度
            await backupConflict('server_newer'); await markSynced(r.data.rev, r.data.data);
            hooks.onSaveReplaced(store.data!); hooks.toast('另一台裝置的進度較新，已載入雲端存檔（本機版本已備份）');
          }
          acct.syncState = 'conflict';
        } else if (r.data.state === 'rejected') {
          await backupConflict('rejected:' + r.data.reason);
          if (r.data.data) { await markSynced(r.data.rev, r.data.data); hooks.onSaveReplaced(store.data!); }
          hooks.toast('雲端拒絕了不合理的存檔數值，已還原為伺服器版本'); acct.syncState = 'error';
        }
      } else {
        const r = await call<any>('sg-save', { action: 'pull' }, { timeoutMs: 10000 });
        if (!r.ok) { acct.syncState = 'error'; return; }
        if (r.data.rev > meta.rev && r.data.data) { await markSynced(r.data.rev, r.data.data); hooks.onSaveReplaced(store.data!); }
        acct.syncState = 'ok';
      }
      services.set('cloud', 'ok'); acct.lastSync = Date.now(); lastSyncAt = Date.now();
    } catch { acct.syncState = 'error'; services.set('cloud', 'down', '雲端存檔同步失敗'); }
    finally { syncing = null; emit(); }
  })();
  return syncing;
}
/** 線上對戰結束：由伺服器確認勝負後發放獎勵（每場只能領一次） */
/** 線上對戰獎勵：金幣與經驗由伺服器依正式比賽結果計算（同一比賽只能領一次）。
 *  有雲端存檔 → 伺服器直接寫入並回傳新存檔；訪客沒有雲端存檔 → 依伺服器計算的數值寫入本機存檔 */
export async function claimOnlineReward(matchId: string): Promise<{ granted: number; outcome?: string; grant?: any; levels?: GrantResult | null } | null> {
  if (acct.kind === 'account') await sync('claim');
  const r = await call<any>('sg-save', { action: 'claim', matchId }, { timeoutMs: 12000 });
  if (!r.ok) return null;
  const grant = r.data.grant || null;
  let levels: GrantResult | null = grant?.levels || null;
  if (r.data.rev && r.data.data) { await markSynced(r.data.rev, r.data.data); hooks.onSaveReplaced(store.data!); }
  else if (!r.data.already && store.data) {
    store.data.coins += r.data.granted || 0;
    if (grant?.exp) levels = applyMatchExp(store.data, grant.exp, { [grant.charId]: grant.holed ? 1 : 0 }, [grant.charId]);
    writeSave(store.data, true);
  }
  return { granted: r.data.granted || 0, outcome: r.data.outcome, grant, levels };
}

// ---------- 訪客升級正式帳號 ----------
export async function register(nickname: string, email: string, password: string): Promise<string | null> {
  const c = sb(); if (!c) return '伺服器設定未完成';
  if (!navigator.onLine) return '網路未連線';
  let s: Session;
  try { s = await ensureSession(); } catch (e) { return authErr(e); }
  if (!s.user.is_anonymous) return '目前已登入正式帳號';
  const uid = s.user.id;
  // 先把訪客進度上傳到雲端（同一個 UID）：之後不論在哪個瀏覽器點認證信，都能找回同一份進度
  if (store.data) { store.data.name = nickname; writeSave(store.data, true); }
  await sync('bind', true);
  void call('sg-save', { action: 'profile', nickname, charId: store.data?.charId });
  const r = await c.auth.updateUser({ email, data: { nickname } }, { emailRedirectTo: siteUrl() + '?auth=bind' });
  if (r.error) { mailErr(r.error); return authErr(r.error); }
  if (r.data.user?.id !== uid) return 'UID 不一致，已停止綁定';   // 理論上不會發生：updateUser 不會換 UID
  pendingPassword = password;
  try { localStorage.setItem(BIND_KEY, JSON.stringify({ email, uid, at: Date.now() })); } catch { /* ignore */ }
  services.set('mail', 'ok'); acct.pendingEmail = email; emit();
  return null;
}
/** 重新整理認證狀態（向伺服器確認，前端不自行判斷） */
export async function refreshStatus(): Promise<{ confirmed: boolean; needPassword: boolean; uidSame: boolean; err?: string }> {
  const c = sb(); if (!c) return { confirmed: false, needPassword: false, uidSame: false, err: '伺服器設定未完成' };
  const b = readBind();
  const r = await c.auth.getUser();
  if (r.error || !r.data.user) return { confirmed: false, needPassword: false, uidSame: false, err: authErr(r.error) };
  const u = r.data.user;
  const confirmed = !u.is_anonymous && !!u.email;
  const uidSame = !b || b.uid === u.id;
  if (!confirmed) return { confirmed, needPassword: false, uidSame };
  await c.auth.refreshSession().catch(() => null);
  apply((await c.auth.getSession()).data.session);
  await finishBind();
  return { confirmed, needPassword: !pendingPasswordUsed, uidSame };
}
let pendingPasswordUsed = false;
async function finishBind() {
  const c = sb()!; const s = (await c.auth.getSession()).data.session; if (!s || s.user.is_anonymous) return;
  await adoptSlotFor(s);
  if (pendingPassword) {
    const r = await c.auth.updateUser({ password: pendingPassword });
    if (!r.error) { pendingPasswordUsed = true; pendingPassword = null; }
  }
  try { localStorage.removeItem(BIND_KEY); } catch { /* ignore */ }
  if (store.data) void call('sg-save', { action: 'profile', nickname: store.data.name, charId: store.data.charId });
  await sync('bound', true);
  hooks.onIdentityChange();
}
export async function resendBind(): Promise<string | null> {
  const c = sb(); const b = readBind(); const email = acct.pendingEmail || b?.email;
  if (!c || !email) return '沒有等待認證的信箱';
  const r = await c.auth.resend({ type: 'email_change', email, options: { emailRedirectTo: siteUrl() + '?auth=bind' } });
  if (r.error) { mailErr(r.error); return authErr(r.error); }
  return null;
}
export async function changePendingEmail(email: string): Promise<string | null> {
  const c = sb(); if (!c) return '伺服器設定未完成';
  const r = await c.auth.updateUser({ email }, { emailRedirectTo: siteUrl() + '?auth=bind' });
  if (r.error) { mailErr(r.error); return authErr(r.error); }
  const b = readBind(); try { localStorage.setItem(BIND_KEY, JSON.stringify({ email, uid: b?.uid || acct.uid, at: Date.now() })); } catch { /* ignore */ }
  acct.pendingEmail = email; emit(); return null;
}
/** 在其他瀏覽器（例如 Gmail App）點認證信後，在那裡設定密碼 */
export async function setPassword(password: string): Promise<string | null> {
  const r = await sb()!.auth.updateUser({ password });
  if (r.error) return authErr(r.error);
  pendingPasswordUsed = true; pendingPassword = null; return null;
}

// ---------- 登入既有帳號 ----------
export async function login(email: string, password: string): Promise<string | null> {
  const c = sb(); if (!c) return '伺服器設定未完成';
  if (!navigator.onLine) return '網路未連線';
  // 先保存訪客進度與訪客身分備份（不覆蓋、不刪除、不合併）
  await flushSave();
  const cur = (await c.auth.getSession()).data.session; if (cur?.user.is_anonymous) backupGuestSession(cur);
  const r = await c.auth.signInWithPassword({ email, password });
  if (r.error || !r.data.session) { services.set('auth', r.error?.status && r.error.status >= 500 ? 'down' : 'ok'); return authErr(r.error); }
  services.set('auth', 'ok');
  apply(r.data.session);
  hooks.onIdentityChange();
  await adoptSlotFor(r.data.session);
  await sync('login', true);
  return null;
}
/** 登出正式帳號：先同步存檔，清除 Session，回到本裝置原本的訪客 */
export async function logout(): Promise<string | null> {
  const c = sb(); if (!c) return null;
  if (acct.kind === 'account') await Promise.race([sync('logout', true), new Promise(r => setTimeout(r, 6000))]);
  await flushSave();
  await c.auth.signOut({ scope: 'local' }).catch(() => null);
  hooks.onIdentityChange();
  let s = await restoreGuestSession().catch(() => null);
  if (!s) { try { s = await ensureSession(); } catch { s = null; } }
  apply(s);
  hooks.onSaveReplaced(await switchSlot('guest', s?.user.id ?? null));
  if (s) await bindGuestUid(s.user.id);
  return null;
}

// ---------- 忘記密碼／重設 ----------
export async function forgot(email: string): Promise<string | null> {
  const c = sb(); if (!c) return '伺服器設定未完成';
  const r = await c.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() + '?auth=recovery' });
  if (r.error) {
    mailErr(r.error);
    const code = (r.error as any).code;
    // 只有寄信服務本身的問題才顯示錯誤；帳號是否存在一律不透露
    if (code === 'over_email_send_rate_limit' || code === 'email_address_not_authorized' || r.error.status === 429 || (r.error.status ?? 0) >= 500 || !navigator.onLine) return authErr(r.error);
  }
  return null;
}
export async function resetPassword(password: string): Promise<string | null> {
  const c = sb()!; const s = (await c.auth.getSession()).data.session;
  if (!s || s.user.is_anonymous) return '重設連結無效或已過期，請重新申請';
  const r = await c.auth.updateUser({ password });
  if (r.error) return authErr(r.error);
  await c.auth.signOut({ scope: 'others' }).catch(() => null);   // 其他裝置的舊 Session 失效
  recoveryMode = false;
  return null;
}

// ---------- 帳號管理 ----------
export async function changeEmail(email: string): Promise<string | null> {
  const r = await sb()!.auth.updateUser({ email }, { emailRedirectTo: siteUrl() + '?auth=email' });
  if (r.error) { mailErr(r.error); return authErr(r.error); }
  acct.pendingEmail = email; emit(); return null;
}
export async function changePassword(password: string): Promise<string | null> {
  const r = await sb()!.auth.updateUser({ password });
  return r.error ? authErr(r.error) : null;
}
export async function setNickname(n: string): Promise<string | null> {
  if (!store.data) return null;
  store.data.name = n; writeSave(store.data, true);
  if (acct.kind !== 'none' && navigator.onLine) { void call('sg-save', { action: 'profile', nickname: n, charId: store.data.charId }); if (acct.kind === 'account') void sync('nickname'); }
  return null;
}
export const maskEmail = (e: string | null) => { if (!e) return '—'; const [a, d] = e.split('@'); return (a.length <= 2 ? a[0] + '*' : a[0] + '*'.repeat(Math.min(6, a.length - 2)) + a[a.length - 1]) + '@' + d; };
