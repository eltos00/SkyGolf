// 雲端存檔：pull / push（樂觀鎖＋交易 ID 防重複）/ claim（線上勝利獎勵，伺服器驗證）/ profile（暱稱）
// 訪客（匿名）與正式帳號都可呼叫：資料一律綁定 Auth UID，綁定信箱後 UID 不變，雲端存檔沿用
import { ApiError, rateLimit, rpc, serve, cleanNick } from '../_shared/http.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve('sg-save', async ({ body, sb, uid }) => {
  const a = body.action;
  if (a === 'pull') {
    await rateLimit(sb, uid, 'save_pull', 30, 60);
    return await rpc(sb, 'sg_save_pull', { p_user: uid });
  }
  if (a === 'push') {
    await rateLimit(sb, uid, 'save_push', 30, 60);
    if (!UUID.test(String(body.txId))) throw new ApiError(400, 'BAD_REQUEST', 'txId 格式錯誤');
    if (!body.data || typeof body.data !== 'object') throw new ApiError(400, 'BAD_REQUEST', '缺少存檔資料');
    if (JSON.stringify(body.data).length > 64_000) throw new ApiError(413, 'BAD_REQUEST', '存檔過大');
    return await rpc(sb, 'sg_save_push', { p_user: uid, p_base_rev: Number(body.baseRev) || 0, p_data: body.data, p_tx: body.txId, p_device: String(body.deviceId || '').slice(0, 64) });
  }
  if (a === 'claim') {
    await rateLimit(sb, uid, 'reward_claim', 20, 60);
    if (!UUID.test(String(body.matchId))) throw new ApiError(400, 'BAD_REQUEST', 'matchId 格式錯誤');
    return await rpc(sb, 'sg_claim_online_reward', { p_user: uid, p_match: body.matchId });
  }
  if (a === 'profile') {
    await rateLimit(sb, uid, 'profile', 10, 60);
    await rpc(sb, 'sg_profile_set', { p_user: uid, p_nick: cleanNick(body.nickname), p_char: typeof body.charId === 'string' ? body.charId.slice(0, 24) : null });
    return { ok: true };
  }
  throw new ApiError(400, 'BAD_REQUEST', '未知的操作');
});
