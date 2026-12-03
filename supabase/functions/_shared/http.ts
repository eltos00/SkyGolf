// Edge Functions 共用：CORS、請求 ID、錯誤分類、身分驗證、service_role 用戶端
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

const DEFAULT_ORIGINS = ['https://skygolf.dpdns.org', 'https://eltos00.github.io', 'http://localhost:5173', 'http://localhost:4173', 'http://127.0.0.1:5173', 'http://127.0.0.1:4173'];
/** 允許的來源：環境變數 SG_ALLOWED_ORIGINS（逗號分隔，例如 https://eltos00.github.io）＋本機開發 */
export function allowedOrigins(): string[] {
  const env = (Deno.env.get('SG_ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
  return [...env, ...DEFAULT_ORIGINS];
}
/** 支援 https://*.example.com 萬用字元（只比對子網域） */
export function originOk(o: string): boolean {
  return allowedOrigins().some(a => a === o || (a.includes('://*.') && o.startsWith(a.slice(0, a.indexOf('*'))) && o.endsWith(a.slice(a.indexOf('*') + 1)) && !o.slice(a.indexOf('*'), o.length - (a.length - a.indexOf('*') - 1)).includes('/')));
}
export function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') || '';
  const ok = originOk(o);
  return {
    'Access-Control-Allow-Origin': ok ? o : allowedOrigins()[0] || 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-request-id',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Expose-Headers': 'x-request-id',
    'Vary': 'Origin',
  };
}
export function originAllowed(req: Request) {
  const o = req.headers.get('origin');
  if (o && !originOk(o)) console.warn('[origin-denied]', o);
  return !o || originOk(o);       // 無 Origin（伺服器端呼叫、測試）允許，由 JWT 把關
}

/** 錯誤分類：retryable 告訴客戶端能不能自動重試；HTTP 狀態碼照實回傳，不一律 400 */
export type ErrCode =
  | 'BAD_REQUEST' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'RATE_LIMITED' | 'INTERNAL' | 'ORIGIN_DENIED' | string;
export class ApiError extends Error {
  constructor(public status: number, public code: ErrCode, message: string, public retryable = false, public extra: Record<string, unknown> = {}) { super(message); }
}
const STATUS_OF: Record<string, [number, boolean]> = {
  ROOM_NOT_FOUND: [404, false], MATCH_NOT_FOUND: [404, false], SHOT_NOT_FOUND: [404, false],
  ROOM_FULL: [409, false], ROOM_NOT_WAITING: [409, false], ROOM_BUSY: [409, false], ALREADY_IN_ROOM: [409, false],
  NOT_YOUR_TURN: [409, false], STALE_TURN: [409, false], VERSION_MISMATCH: [409, false], MATCH_NOT_ACTIVE: [409, false],
  PLAYER_DONE: [409, false], SHOT_IN_PROGRESS: [409, true], SHOT_ID_CONFLICT: [409, false], SHOT_NOT_RESERVED: [409, false],
  NOT_HOST: [403, false], NOT_MEMBER: [403, false], NEED_PLAYERS: [409, false], NOT_ALL_READY: [409, false], CODE_EXHAUSTED: [503, true],
};
/** 把 RPC 回傳的 {error} 轉成 ApiError */
export function rpcError(code: string, extra: Record<string, unknown> = {}) {
  const [st, retry] = STATUS_OF[code] || [400, false];
  return new ApiError(st, code, code, retry, extra);
}

export function admin(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
}

/** 由 Authorization 標頭驗證玩家：身分一律以伺服器驗證的 Auth UID 為準，不採信前端送來的 playerId */
export async function requireUser(req: Request, sb: SupabaseClient) {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jwt) throw new ApiError(401, 'UNAUTHORIZED', '未登入');
  const { data, error } = await sb.auth.getUser(jwt);
  if (error || !data.user) throw new ApiError(401, 'UNAUTHORIZED', '登入已失效', false);
  return data.user;
}

export async function rateLimit(sb: SupabaseClient, uid: string, action: string, limit: number, windowSec: number) {
  const { data, error } = await sb.rpc('sg_rate_hit', { p_user: uid, p_action: action, p_limit: limit, p_window_sec: windowSec });
  if (error) throw new ApiError(500, 'INTERNAL', '頻率限制檢查失敗', true);
  if (data !== true) throw new ApiError(429, 'RATE_LIMITED', '操作太頻繁，請稍後再試', true, { retryAfter: windowSec });
}

export async function rpc<T = any>(sb: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new ApiError(500, 'INTERNAL', `資料庫錯誤：${error.message}`, true);
  if (data && typeof data === 'object' && 'error' in (data as any) && (data as any).error) throw rpcError((data as any).error, data as any);
  return data as T;
}

/** 統一處理：OPTIONS、來源檢查、JSON 解析、錯誤輸出與請求 ID */
export function serve(fnName: string, handler: (ctx: { req: Request; body: any; sb: SupabaseClient; uid: string; nickname?: string }) => Promise<unknown>) {
  Deno.serve(async (req) => {
    const rid = req.headers.get('x-request-id') || crypto.randomUUID();
    const h = { ...cors(req), 'content-type': 'application/json', 'x-request-id': rid };
    if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
    try {
      if (!originAllowed(req)) throw new ApiError(403, 'ORIGIN_DENIED', '來源未被允許');
      if (req.method !== 'POST') throw new ApiError(405, 'BAD_REQUEST', '只接受 POST');
      let body: any = {};
      try { body = await req.json(); } catch { throw new ApiError(400, 'BAD_REQUEST', 'JSON 格式錯誤'); }
      const sb = admin();
      const user = await requireUser(req, sb);
      sb.rpc('sg_stat_hit', { p_fn: fnName, p_action: String(body?.action || '') }).then(() => {}, () => {});
      const data = await handler({ req, body, sb, uid: user.id });
      return new Response(JSON.stringify({ ok: true, data, requestId: rid }), { status: 200, headers: h });
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL', (e as Error)?.message || '伺服器錯誤', true);
      if (err.status >= 500) console.error(`[${fnName}] ${rid}`, e);
      return new Response(JSON.stringify({ ok: false, error: { code: err.code, message: err.message, retryable: err.retryable, ...err.extra }, requestId: rid }), { status: err.status, headers: h });
    }
  });
}

export const cleanNick = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || '球手';
