// sg-match：權威快照（斷線重連、重新整理後一律以此為準）與遺漏事件補齊
import { ApiError, rpc, serve } from '../_shared/http.ts';

serve('sg-match', async ({ body, sb, uid }) => {
  const roomId = String(body.roomId || '');
  const { data: mem } = await sb.from('sg_room_members').select('user_id').eq('room_id', roomId).eq('user_id', uid).maybeSingle();
  if (!mem) throw new ApiError(403, 'NOT_MEMBER', '你不是這個房間的成員');
  if (body.action === 'snapshot') {
    await sb.from('sg_room_members').update({ last_seen: new Date().toISOString() }).eq('room_id', roomId).eq('user_id', uid);
    return await rpc(sb, 'sg_match_snapshot', { p_room: roomId });
  }
  if (body.action === 'events') {
    // 補齊 afterId 之後的事件（最多 200 筆）
    const after = Number(body.afterId) || 0;
    const { data, error } = await sb.from('sg_match_events').select('*').eq('room_id', roomId).gt('id', after).order('id').limit(200);
    if (error) throw new ApiError(500, 'INTERNAL', error.message, true);
    return data;
  }
  throw new ApiError(400, 'BAD_REQUEST', '未知的操作');
});
