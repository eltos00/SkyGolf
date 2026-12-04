// sg-room：建立、加入、離開、準備、開始／再戰、公開房間列表
import { ApiError, cleanNick, rateLimit, rpc, serve } from '../_shared/http.ts';
import { holeSetup } from '../_shared/course.ts';
import { CHARACTERS } from '../_shared/game/gameData.ts';
import { abilityFromSave } from '../_shared/game/progression.ts';

const charOk = (id: unknown) => typeof id === 'string' && CHARACTERS.some(c => c.id === id && c.artReady);

serve('sg-room', async ({ body, sb, uid }) => {
  const a = body.action;
  if (a === 'create') {
    await rateLimit(sb, uid, 'room_create', 5, 60);
    if (!charOk(body.charId)) throw new ApiError(400, 'BAD_REQUEST', '角色不存在');
    sb.rpc('sg_cleanup').then(() => {}, () => {});          // 順手清理過期房間（不等待）
    return await rpc(sb, 'sg_room_create', { p_user: uid, p_nick: cleanNick(body.nickname), p_char: body.charId, p_public: !!body.isPublic });
  }
  if (a === 'join') {
    // 房間代碼防暴力嘗試：每分鐘 10 次、每小時 60 次
    await rateLimit(sb, uid, 'room_join', 10, 60);
    await rateLimit(sb, uid, 'room_join_h', 60, 3600);
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) throw new ApiError(400, 'BAD_REQUEST', '房間代碼為 6 碼');
    if (!charOk(body.charId)) throw new ApiError(400, 'BAD_REQUEST', '角色不存在');
    return await rpc(sb, 'sg_room_join', { p_user: uid, p_code: code, p_nick: cleanNick(body.nickname), p_char: body.charId });
  }
  if (a === 'leave') return await rpc(sb, 'sg_room_leave', { p_user: uid, p_room: body.roomId });
  if (a === 'ready') {
    await rateLimit(sb, uid, 'room_ready', 30, 60);
    if (body.charId != null && !charOk(body.charId)) throw new ApiError(400, 'BAD_REQUEST', '角色不存在');
    return await rpc(sb, 'sg_room_ready', { p_user: uid, p_room: body.roomId, p_ready: !!body.ready, p_char: body.charId ?? null });
  }
  if (a === 'start') {
    await rateLimit(sb, uid, 'room_start', 10, 60);
    const { data: room, error } = await sb.from('sg_rooms').select('course_id, hole_idx').eq('id', body.roomId).single();
    if (error || !room) throw new ApiError(404, 'ROOM_NOT_FOUND', '房間不存在');
    const s = holeSetup(room.course_id, room.hole_idx);
    // 能力快照：依每位成員的雲端存檔，以共用規則驗證配點後計算實際能力（沒有雲端存檔或驗證失敗 → 內定能力）
    const { data: mem } = await sb.from('sg_room_members').select('user_id, char_id').eq('room_id', body.roomId);
    const ids = (mem || []).map((m: any) => m.user_id);
    const { data: saves } = ids.length ? await sb.from('sg_saves').select('user_id, data').in('user_id', ids) : { data: [] as any[] };
    const abilities: Record<string, number[]> = {};
    for (const m of mem || []) abilities[m.user_id] = abilityFromSave((saves || []).find((x: any) => x.user_id === m.user_id)?.data, m.char_id);
    return await rpc(sb, 'sg_match_start', { p_user: uid, p_room: body.roomId, p_par: s.par, p_tee: s.tee, p_cup: s.cup, p_wind: s.wind, p_abilities: abilities });
  }
  if (a === 'list') {
    await rateLimit(sb, uid, 'room_list', 30, 60);
    // 公開房間只暴露必要資訊：代碼、房主暱稱、人數
    const { data, error } = await sb.from('sg_rooms').select('code, max_players, created_at, sg_room_members(nickname, seat)')
      .eq('is_public', true).eq('status', 'waiting').order('last_activity', { ascending: false }).limit(20);
    if (error) throw new ApiError(500, 'INTERNAL', error.message, true);
    return (data || []).map((r: any) => ({ code: r.code, players: r.sg_room_members.length, max: r.max_players, host: (r.sg_room_members.find((m: any) => m.seat === 0) || r.sg_room_members[0])?.nickname || '' }))
      .filter((r: any) => r.players < r.max);
  }
  throw new ApiError(400, 'BAD_REQUEST', '未知的操作');
});
