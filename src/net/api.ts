// 統一 API 服務層：所有房間、對戰、擊球操作都經過這裡（UI 元件不直接碰 Supabase）
// - 請求逾時（AbortController）、請求 ID、HTTP 狀態碼保留、錯誤分類、可重試／不可重試
// - 401 會先嘗試更新 Session 再重送一次
import { ensureSession, publishableKey, sb, supabaseUrl, OfflineError } from './sb';
import { services, type ServiceId } from './services';

export type ErrKind = 'NETWORK' | 'TIMEOUT' | 'AUTH' | 'RATE_LIMITED' | 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN' | 'BAD_REQUEST' | 'SERVER' | 'NOT_CONFIGURED';
export interface ApiErr { kind: ErrKind; code: string; message: string; status: number; retryable: boolean; requestId?: string; extra?: any }
export type ApiResult<T> = { ok: true; data: T; requestId: string } | { ok: false; error: ApiErr };

const kindOf = (st: number): ErrKind => st === 401 ? 'AUTH' : st === 403 ? 'FORBIDDEN' : st === 404 ? 'NOT_FOUND' : st === 409 ? 'CONFLICT' : st === 429 ? 'RATE_LIMITED' : st >= 500 ? 'SERVER' : 'BAD_REQUEST';
export const diag = { calls: 0, failures: 0, lastError: null as ApiErr | null, lastLatencyMs: 0 };

export async function call<T = any>(fn: 'sg-room' | 'sg-match' | 'sg-shot' | 'sg-save', body: Record<string, unknown>, opt: { timeoutMs?: number } = {}): Promise<ApiResult<T>> {
  if (!sb()) return { ok: false, error: { kind: 'NOT_CONFIGURED', code: 'NOT_CONFIGURED', message: '線上對戰伺服器尚未設定', status: 0, retryable: false } };
  if (services.maintenance.has(SVC[fn])) return { ok: false, error: { kind: 'SERVER', code: 'MAINTENANCE', message: '多人房間服務維護中', status: 503, retryable: true } };
  const rid = crypto.randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    let token: string;
    if (!navigator.onLine) return fail({ kind: 'NETWORK', code: 'OFFLINE', message: '網路未連線', status: 0, retryable: true }, fn);
    try { token = (await ensureSession()).access_token; }
    catch (e) {
      if (e instanceof OfflineError) return fail({ kind: 'NETWORK', code: 'OFFLINE', message: '網路未連線', status: 0, retryable: true }, fn);
      services.set('auth', 'down', (e as Error).message);
      return fail({ kind: 'AUTH', code: 'AUTH', message: '身分驗證服務暫時無法連線：' + (e as Error).message, status: 401, retryable: true }, fn);
    }
    const ac = new AbortController(); const t0 = performance.now();
    const timer = setTimeout(() => ac.abort(), opt.timeoutMs ?? 10000);
    diag.calls++;
    try {
      const r = await fetch(`${supabaseUrl()}/functions/v1/${fn}`, {
        method: 'POST', signal: ac.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, apikey: publishableKey(), 'x-request-id': rid },
        body: JSON.stringify(body),
      });
      diag.lastLatencyMs = Math.round(performance.now() - t0);
      const j = await r.json().catch(() => null);
      if (r.ok && j?.ok) { services.set(SVC[fn], 'ok'); return { ok: true, data: j.data as T, requestId: rid }; }
      if (r.status === 401 && attempt === 0) { await sb()!.auth.refreshSession().catch(() => null); continue; }
      const e = j?.error || {};
      return fail({ kind: kindOf(r.status), code: e.code || String(r.status), message: e.message || `HTTP ${r.status}`, status: r.status, retryable: !!e.retryable || r.status >= 500, requestId: j?.requestId || rid, extra: e }, fn);
    } catch (e) {
      const aborted = (e as Error).name === 'AbortError';
      return fail({ kind: aborted ? 'TIMEOUT' : 'NETWORK', code: aborted ? 'TIMEOUT' : 'NETWORK', message: aborted ? '連線逾時' : '網路連線中斷', status: 0, retryable: true, requestId: rid }, fn);
    } finally { clearTimeout(timer); }
  }
  return fail({ kind: 'AUTH', code: 'AUTH', message: '登入已失效', status: 401, retryable: false });
}
const SVC: Record<string, ServiceId> = { 'sg-room': 'rooms', 'sg-match': 'rooms', 'sg-shot': 'rooms', 'sg-save': 'cloud' };
function fail(error: ApiErr, fn?: string): { ok: false; error: ApiErr } {
  diag.failures++; diag.lastError = error;
  // 依錯誤種類更新對應服務的狀態（伺服器錯誤／逾時才算服務異常；玩家操作錯誤不算）
  if (fn && ['SERVER', 'TIMEOUT', 'NETWORK'].includes(error.kind)) services.set(SVC[fn], error.code === 'OFFLINE' ? 'offline' : 'down', error.message);
  return { ok: false, error };
}

/** 錯誤訊息（給玩家看的中文） */
export function errText(e: ApiErr) {
  const m: Record<string, string> = {
    ROOM_NOT_FOUND: '找不到這個房間代碼', ROOM_FULL: '房間已滿', ROOM_NOT_WAITING: '房間已開始比賽', ALREADY_IN_ROOM: '你已經在另一個房間中',
    NOT_YOUR_TURN: '還沒輪到你', STALE_TURN: '回合已變更，已重新同步', NOT_HOST: '只有房主可以開始', NEED_PLAYERS: '需要兩名玩家才能開始',
    NOT_ALL_READY: '對手尚未準備', RATE_LIMITED: '操作太頻繁，請稍後再試', NOT_CONFIGURED: '線上對戰伺服器尚未設定',
    OFFLINE: '網路未連線，可先進行離線單人遊戲', TIMEOUT: '連線逾時，請重試', NETWORK: '對戰連線中斷，請重試', MAINTENANCE: '多人房間服務維護中',
  };
  return m[e.code] || e.message;
}
