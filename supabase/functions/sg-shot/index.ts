// sg-shot：擊球驗證與正式結果計算
// 流程：預留（資料庫交易＋鎖，驗證回合／版本／shot_id）→ 計算（不持有鎖）→ 正式提交（交易＋鎖）
// 相同 shot_id 重送：已提交 → 回傳原結果；仍在預留 → 以相同輸入重新計算並提交（確定性），桿數與技巧獎金不會重複增加
// V3.9：擊球點、方向指令、球技 ID 一併驗證；球技是否成立與獎金金額只由伺服器判定
import { ApiError, rateLimit, rpc, serve } from '../_shared/http.ts';
import { holeOf } from '../_shared/course.ts';
import { resolveShot, scoreName, validateInput, type ShotInput } from '../_shared/game/rules.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve('sg-shot', async ({ body, sb, uid }) => {
  if (body.action === 'status') {
    // 逾時後先查詢：這個 shot_id 是否已經成功
    if (!UUID.test(body.shotId)) throw new ApiError(400, 'BAD_REQUEST', 'shotId 格式錯誤');
    const { data } = await sb.from('sg_shots').select('status, result, user_id').eq('id', body.shotId).maybeSingle();
    if (!data || data.user_id !== uid) return { state: 'unknown' };
    return { state: data.status, result: data.status === 'committed' ? data.result : null };
  }
  if (body.action !== 'shoot') throw new ApiError(400, 'BAD_REQUEST', '未知的操作');
  await rateLimit(sb, uid, 'shot', 20, 60);
  const { shotId, matchId, turnId, version } = body;
  if (![shotId, matchId, turnId].every(x => UUID.test(String(x)))) throw new ApiError(400, 'BAD_REQUEST', 'ID 格式錯誤');
  const input = body.input as ShotInput;
  const bad = validateInput(input);
  if (bad) throw new ApiError(400, 'BAD_REQUEST', bad);

  const rsv = await rpc<any>(sb, 'sg_shot_reserve', { p_shot: shotId, p_match: matchId, p_turn: turnId, p_user: uid, p_version: Number.isFinite(version) ? version : null, p_input: input });
  if (rsv.state === 'committed') return { state: 'committed', result: rsv.result, duplicate: true };

  let outcome;
  try {
    const hole = holeOf(rsv.course_id, rsv.hole_idx);
    const inp = rsv.input as ShotInput;                    // 以預留時記錄的輸入為準（重送不可改變輸入）
    // 權威狀態：擊球前桿數、標準桿、比賽統計（GP、連續優異擊球、比賽內能量）皆取自資料庫，不採用客戶端數值
    const o = resolveShot(hole, rsv.char_id, rsv.start_pos, inp, rsv.wind, { strokes: rsv.strokes, par: rsv.par, stats: rsv.stats, holeGp: rsv.gp, ability: rsv.ability });
    const strokes = rsv.strokes + o.strokesAdded;
    // 只回傳客戶端播放需要的資料：軌跡取樣點、事件、結束狀態（不傳整個 hole）
    outcome = {
      grade: o.grade, end: o.end, final: o.final, penalty: o.penalty, strokesAdded: o.strokesAdded, holed: o.holed,
      distance: Math.round(o.distance * 100) / 100, name: o.holed ? scoreName(strokes, rsv.par, true) : null,
      skill: o.skill, spinShot: o.spinShot, spinR: Math.round(o.spinR * 1000) / 1000,
      bonus: o.bonus, gpAdded: o.gpAdded, stats: o.stats,
      res: { samples: Array.from(o.res.samples, (v: number) => Math.round(v * 1000) / 1000), sampleDt: o.res.sampleDt, events: o.res.events, end: o.res.end,
        final: o.res.final, lastLand: o.res.lastLand, carry: o.res.carry, total: o.res.total, apex: o.res.apex, duration: o.res.duration },
    };
  } catch (e) {
    await sb.rpc('sg_shot_fail', { p_shot: shotId });
    throw new ApiError(500, 'INTERNAL', '擊球計算失敗：' + (e as Error).message, true);
  }
  const c = await rpc<any>(sb, 'sg_shot_commit', { p_shot: shotId, p_outcome: outcome });
  return { state: 'committed', result: c.result, version: c.version, nextTurnUser: c.next_turn_user, nextTurnId: c.next_turn_id, finished: c.finished, event: c.event };
});
