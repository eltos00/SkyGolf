// 雲端存檔：pull / push（樂觀鎖＋交易 ID 防重複）/ claim（線上勝利獎勵，伺服器驗證）/ profile（暱稱）
// 訪客（匿名）與正式帳號都可呼叫：資料一律綁定 Auth UID，綁定信箱後 UID 不變，雲端存檔沿用
import { ApiError, rateLimit, rpc, serve, cleanNick } from '../_shared/http.ts';
import { sanitizeAllChars, onlineReward, applyMatchExp } from '../_shared/game/progression.ts';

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
    // 角色養成資料以共用規則驗證：自由點數 ≤ 等級−1、單項 ≤ 30、總能力 ≤ 120，不合法者修正
    const data = { ...body.data, chars: sanitizeAllChars(body.data.chars) };
    return await rpc(sb, 'sg_save_push', { p_user: uid, p_base_rev: Number(body.baseRev) || 0, p_data: data, p_tx: body.txId, p_device: String(body.deviceId || '').slice(0, 64) });
  }
  if (a === 'claim') {
    await rateLimit(sb, uid, 'reward_claim', 20, 60);
    if (!UUID.test(String(body.matchId))) throw new ApiError(400, 'BAD_REQUEST', 'matchId 格式錯誤');
    // 伺服器依正式比賽結果計算金幣與經驗；領取紀錄與雲端存檔同一交易寫入，同一比賽只能領一次
    for (let attempt = 0; attempt < 3; attempt++) {
      const pre: any = await rpc(sb, 'sg_claim_prepare', { p_user: uid, p_match: body.matchId });
      if (pre.already) return { granted: 0, already: true, outcome: pre.outcome, winner: pre.winner, grant: pre.grant };
      const rw = onlineReward({ outcome: pre.outcome, winner: pre.winner, summary: pre.summary, uid, charId: pre.char_id, holed: pre.holed, result: pre.result, gp: pre.gp || 0, shots: pre.shots || [] });
      let data: any = null, levels: any = null;
      if (pre.save?.data) {
        data = structuredClone(pre.save.data);
        data.coins = Math.min(99999999, (Number(data.coins) || 0) + rw.coins);
        if (rw.exp) levels = applyMatchExp(data, rw.exp, { [pre.char_id]: pre.holed ? 1 : 0 }, [pre.char_id]);
      }
      const grant = { coins: rw.coins, exp: rw.exp, levels, outcome: rw.outcome, gp: pre.gp || 0, charId: pre.char_id, holed: !!pre.holed };
      const { data: res, error } = await sb.rpc('sg_claim_commit', { p_user: uid, p_match: body.matchId, p_coins: rw.coins, p_grant: grant, p_base_rev: pre.save?.rev ?? 0, p_data: data });
      if (error && /SAVE_CONFLICT/.test(error.message)) continue;          // 存檔剛好被其他裝置更新：重新讀取後再算一次
      if (error) throw new ApiError(500, 'INTERNAL', '獎勵發放失敗：' + error.message, true);
      if (res?.error) throw new ApiError(res.error === 'NOT_MEMBER' ? 403 : 404, res.error, res.error);
      return { granted: res.already ? 0 : rw.coins, already: !!res.already, outcome: rw.outcome, gp: pre.gp || 0, grant, rev: res.rev, data: res.data };
    }
    throw new ApiError(409, 'SAVE_CONFLICT', '存檔正在同步，請稍後再領取', true);
  }
  if (a === 'profile') {
    await rateLimit(sb, uid, 'profile', 10, 60);
    await rpc(sb, 'sg_profile_set', { p_user: uid, p_nick: cleanNick(body.nickname), p_char: typeof body.charId === 'string' ? body.charId.slice(0, 24) : null });
    return { ok: true };
  }
  throw new ApiError(400, 'BAD_REQUEST', '未知的操作');
});
