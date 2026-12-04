-- 《飛天高球》V3.9：技巧獎金 GP 與比賽統計（同桿時以 GP 決定勝負）
-- 只新增欄位與替換三個函式；不修改其他資料表。所有函式仍只允許 service_role（Edge Functions）呼叫。
alter table public.sg_match_players add column if not exists gp int not null default 0;
alter table public.sg_match_players add column if not exists stats jsonb not null default '{}'::jsonb;

-- 預留擊球：多回傳球員目前的 GP 與比賽統計（連續優異擊球、比賽內能量），供 Edge Function 權威計算
create or replace function public.sg_shot_reserve(p_shot uuid, p_match uuid, p_turn uuid, p_user uuid, p_version int, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.sg_matches; pl public.sg_match_players; s public.sg_shots;
begin
  perform pg_advisory_xact_lock(hashtext('sg_match:' || p_match));
  select * into s from public.sg_shots where id = p_shot;
  if found then
    if s.user_id <> p_user then return jsonb_build_object('error', 'SHOT_ID_CONFLICT'); end if;
    if s.status = 'committed' then return jsonb_build_object('state', 'committed', 'result', s.result); end if;
    if s.status = 'reserved' then
      select * into m from public.sg_matches where id = p_match;
      select * into pl from public.sg_match_players where match_id = p_match and user_id = p_user;
      return jsonb_build_object('state', 'reserved', 'start_pos', s.start_pos, 'input', s.input, 'char_id', pl.char_id, 'wind', m.wind, 'course_id', m.course_id, 'hole_idx', m.hole_idx, 'strokes', pl.strokes, 'par', m.par, 'gp', pl.gp, 'stats', pl.stats);
    end if;
    -- failed：允許以相同 shot_id 重新預留
    delete from public.sg_shots where id = p_shot;
  end if;
  select * into m from public.sg_matches where id = p_match;
  if not found then return jsonb_build_object('error', 'MATCH_NOT_FOUND'); end if;
  if m.status <> 'active' then return jsonb_build_object('error', 'MATCH_NOT_ACTIVE', 'version', m.version); end if;
  if m.turn_user is distinct from p_user then return jsonb_build_object('error', 'NOT_YOUR_TURN', 'version', m.version); end if;
  if m.turn_id is distinct from p_turn then return jsonb_build_object('error', 'STALE_TURN', 'version', m.version); end if;
  if p_version is not null and p_version <> m.version then return jsonb_build_object('error', 'VERSION_MISMATCH', 'version', m.version); end if;
  select * into pl from public.sg_match_players where match_id = p_match and user_id = p_user;
  if not found or pl.done then return jsonb_build_object('error', 'PLAYER_DONE'); end if;
  -- 同一回合已有預留：超過 30 秒視為卡住，標記失敗後接手；否則回報忙碌
  update public.sg_shots set status = 'failed' where match_id = p_match and turn_id = p_turn and status = 'reserved' and created_at < now() - interval '30 seconds';
  if exists (select 1 from public.sg_shots where match_id = p_match and turn_id = p_turn and status <> 'failed') then
    return jsonb_build_object('error', 'SHOT_IN_PROGRESS');
  end if;
  insert into public.sg_shots (id, match_id, turn_id, user_id, stroke_no, input, start_pos) values (p_shot, p_match, p_turn, p_user, pl.strokes + 1, p_input, pl.ball);
  return jsonb_build_object('state', 'reserved', 'start_pos', pl.ball, 'input', p_input, 'char_id', pl.char_id, 'wind', m.wind, 'course_id', m.course_id, 'hole_idx', m.hole_idx, 'strokes', pl.strokes, 'par', m.par, 'gp', pl.gp, 'stats', pl.stats);
end $$;

-- 正式提交：桿數、球位、GP、統計同一交易寫入
create or replace function public.sg_shot_commit(p_shot uuid, p_outcome jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.sg_shots; m public.sg_matches; pl public.sg_match_players; v_strokes int; v_done boolean; v_holed boolean; v_res text;
  v_gp int; nxt uuid; ntid uuid; nver int; cx float8; cz float8; finished boolean := false; payload jsonb;
begin
  select * into s from public.sg_shots where id = p_shot;
  if not found then return jsonb_build_object('error', 'SHOT_NOT_FOUND'); end if;
  perform pg_advisory_xact_lock(hashtext('sg_match:' || s.match_id));
  select * into s from public.sg_shots where id = p_shot;      -- 取得鎖後重讀
  if s.status = 'committed' then return jsonb_build_object('state', 'committed', 'result', s.result); end if;
  if s.status <> 'reserved' then return jsonb_build_object('error', 'SHOT_NOT_RESERVED'); end if;
  select * into m from public.sg_matches where id = s.match_id;
  if m.status <> 'active' or m.turn_id is distinct from s.turn_id then
    update public.sg_shots set status = 'failed' where id = p_shot;
    return jsonb_build_object('error', 'STALE_TURN', 'version', m.version);
  end if;
  select * into pl from public.sg_match_players where match_id = s.match_id and user_id = s.user_id;
  v_strokes := pl.strokes + coalesce((p_outcome->>'strokesAdded')::int, 1);
  v_holed := coalesce((p_outcome->>'holed')::boolean, false);
  v_done := v_holed or v_strokes >= m.par + 6;
  v_res := case when v_holed then p_outcome->>'name' when v_done then 'GIVE UP' else null end;
  -- 技巧獎金：由 Edge Function 依權威狀態計算；這裡再限制單桿上限，並且只在 reserved → committed 時加一次（重送不會重複入帳）
  v_gp := pl.gp + least(3500, greatest(0, coalesce((p_outcome->>'gpAdded')::int, 0)));
  update public.sg_match_players set ball = p_outcome->'final', strokes = v_strokes, holed = v_holed, done = v_done, result = v_res,
    gp = v_gp, stats = case when jsonb_typeof(p_outcome->'stats') = 'object' then (p_outcome->'stats') || jsonb_build_object('gp', v_gp) else stats end
    where match_id = s.match_id and user_id = s.user_id;
  -- 下一位：還沒開球者依座位；之後離洞最遠者先打
  cx := (m.cup->>'x')::float8; cz := (m.cup->>'z')::float8;
  select user_id into nxt from public.sg_match_players where match_id = s.match_id and not done
    order by (strokes = 0) desc, case when strokes = 0 then seat else 0 end,
      sqrt(power((ball->>0)::float8 - cx, 2) + power((ball->>2)::float8 - cz, 2)) desc, seat
    limit 1;
  nver := m.version + 1;
  if nxt is null then finished := true; ntid := null; else ntid := gen_random_uuid(); end if;
  update public.sg_shots set status = 'committed', result = p_outcome, committed_at = now() where id = p_shot;
  update public.sg_matches set version = nver, turn_user = nxt, turn_id = ntid where id = s.match_id;
  payload := jsonb_build_object('shot_id', p_shot, 'user_id', s.user_id, 'input', s.input, 'start_pos', s.start_pos, 'outcome', p_outcome,
    'strokes', v_strokes, 'done', v_done, 'holed', v_holed, 'result', v_res, 'gp', v_gp, 'next_turn_user', nxt, 'next_turn_id', ntid);
  perform public.sg_emit(m.room_id, s.match_id, nver, 'shot', payload);
  if finished then perform public.sg_finish_match(s.match_id, 'complete'); end if;
  return jsonb_build_object('state', 'committed', 'result', p_outcome, 'version', nver, 'next_turn_user', nxt, 'next_turn_id', ntid, 'finished', finished, 'event', payload);
end $$;

create or replace function public.sg_finish_match(p_match uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m public.sg_matches; w uuid; best int; best_gp int; cnt int; tied int; decided text; summary jsonb;
begin
  select * into m from public.sg_matches where id = p_match;
  if not found or m.status <> 'active' then return; end if;
  -- 勝負：第一順位總桿數（未進洞＝99＋桿數，棄權最後）；同桿時技巧獎金 GP 較高者勝；兩者完全相同才平手
  select min(case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) into best from public.sg_match_players where match_id = p_match;
  select max(gp) into best_gp from public.sg_match_players where match_id = p_match
    and (case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) = best;
  select count(*) into cnt from public.sg_match_players where match_id = p_match
    and (case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) = best and gp = best_gp;
  select count(*) into tied from public.sg_match_players where match_id = p_match
    and (case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) = best;
  if cnt = 1 then select user_id into w from public.sg_match_players where match_id = p_match
    and (case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) = best and gp = best_gp; end if;
  decided := case when w is null then 'draw' when tied > 1 then 'gp' else 'strokes' end;
  select jsonb_agg(jsonb_build_object('user_id', user_id, 'nickname', nickname, 'char_id', char_id, 'strokes', strokes, 'holed', holed, 'result', result, 'gp', gp, 'stats', stats) order by seat) into summary
    from public.sg_match_players where match_id = p_match;
  update public.sg_matches set status = case when p_reason = 'aborted' then 'aborted' else 'finished' end, finished_at = now(), version = version + 1, turn_user = null, turn_id = null where id = p_match;
  insert into public.sg_match_results (match_id, room_id, winner, outcome, summary)
    values (p_match, m.room_id, w, case when w is null then 'draw' else 'win' end, jsonb_build_object('players', summary, 'reason', p_reason, 'decided', decided))
    on conflict (match_id) do nothing;
  update public.sg_rooms set status = 'finished' where id = m.room_id;
  update public.sg_room_members set ready = false where room_id = m.room_id;
  perform public.sg_emit(m.room_id, p_match, m.version + 1, 'match_finish', jsonb_build_object('winner', w, 'players', summary, 'reason', p_reason, 'decided', decided));
end $$;

do $$ declare f text; begin
  foreach f in array array['sg_shot_reserve(uuid,uuid,uuid,uuid,int,jsonb)', 'sg_shot_commit(uuid,jsonb)', 'sg_finish_match(uuid,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
