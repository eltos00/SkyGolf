-- 《飛天高球》V4.0：角色 Lv.99／帳號 Lv.1000 成長系統
-- 1. sg_match_players.ability：開局時由伺服器依雲端存檔驗證後鎖定的角色能力快照（比賽中不可變更）
-- 2. sg_match_start 增加 p_abilities（Edge Function sg-room 計算後傳入）
-- 3. 線上獎勵改為「準備 → Edge Function 計算經驗 → 原子提交」：金幣、角色經驗、帳號經驗同一交易寫入，同一比賽只能領一次
-- 4. 存檔合理性檢查：帳號等級上限改為 1000
alter table public.sg_match_players add column if not exists ability jsonb;
alter table public.sg_reward_claims add column if not exists grant_info jsonb;

drop function if exists public.sg_match_start(uuid, uuid, int, jsonb, jsonb, jsonb);
create or replace function public.sg_match_start(p_user uuid, p_room uuid, p_par int, p_tee jsonb, p_cup jsonb, p_wind jsonb, p_abilities jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.sg_rooms; n int; nr int; mid uuid; first_user uuid; tid uuid := gen_random_uuid();
begin
  select * into r from public.sg_rooms where id = p_room;
  if not found then return jsonb_build_object('error', 'ROOM_NOT_FOUND'); end if;
  perform pg_advisory_xact_lock(hashtext('sg_room:' || p_room));
  if r.host_id <> p_user then return jsonb_build_object('error', 'NOT_HOST'); end if;
  if r.status not in ('waiting', 'finished') then return jsonb_build_object('error', 'ROOM_BUSY'); end if;
  select count(*), count(*) filter (where ready or user_id = p_user) into n, nr from public.sg_room_members where room_id = p_room;
  if n < 2 then return jsonb_build_object('error', 'NEED_PLAYERS'); end if;
  if nr < n then return jsonb_build_object('error', 'NOT_ALL_READY'); end if;
  select user_id into first_user from public.sg_room_members where room_id = p_room order by seat limit 1;
  insert into public.sg_matches (room_id, turn_user, turn_id, course_id, hole_idx, par, wind, tee, cup)
    values (p_room, first_user, tid, r.course_id, r.hole_idx, p_par, p_wind, p_tee, p_cup) returning id into mid;
  -- 能力快照：只接受 5 個 0～30 的整數，否則為 null（伺服器端改用內定能力）
  insert into public.sg_match_players (match_id, user_id, seat, nickname, char_id, ball, ability)
    select mid, m.user_id, m.seat, m.nickname, m.char_id, p_tee,
      case when jsonb_typeof(p_abilities->(m.user_id::text)) = 'array' and jsonb_array_length(p_abilities->(m.user_id::text)) = 5
        and not exists (select 1 from jsonb_array_elements(p_abilities->(m.user_id::text)) e where jsonb_typeof(e) <> 'number' or (e::text)::numeric < 0 or (e::text)::numeric > 30)
        then p_abilities->(m.user_id::text) else null end
    from public.sg_room_members m where m.room_id = p_room;
  update public.sg_rooms set status = 'playing', current_match = mid where id = p_room;
  perform public.sg_emit(p_room, mid, 1, 'match_start', jsonb_build_object('match_id', mid, 'turn_user', first_user, 'turn_id', tid));
  return jsonb_build_object('match_id', mid);
end $$;

-- 預留擊球：多回傳鎖定的能力快照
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
      return jsonb_build_object('state', 'reserved', 'start_pos', s.start_pos, 'input', s.input, 'char_id', pl.char_id, 'wind', m.wind, 'course_id', m.course_id, 'hole_idx', m.hole_idx, 'strokes', pl.strokes, 'par', m.par, 'gp', pl.gp, 'stats', pl.stats, 'ability', pl.ability);
    end if;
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
  update public.sg_shots set status = 'failed' where match_id = p_match and turn_id = p_turn and status = 'reserved' and created_at < now() - interval '30 seconds';
  if exists (select 1 from public.sg_shots where match_id = p_match and turn_id = p_turn and status <> 'failed') then
    return jsonb_build_object('error', 'SHOT_IN_PROGRESS');
  end if;
  insert into public.sg_shots (id, match_id, turn_id, user_id, stroke_no, input, start_pos) values (p_shot, p_match, p_turn, p_user, pl.strokes + 1, p_input, pl.ball);
  return jsonb_build_object('state', 'reserved', 'start_pos', pl.ball, 'input', p_input, 'char_id', pl.char_id, 'wind', m.wind, 'course_id', m.course_id, 'hole_idx', m.hole_idx, 'strokes', pl.strokes, 'par', m.par, 'gp', pl.gp, 'stats', pl.stats, 'ability', pl.ability);
end $$;

-- 領取準備：回傳伺服器判定的比賽結果、本人每一桿的正式技巧事件、目前雲端存檔（不寫入任何資料）
create or replace function public.sg_claim_prepare(p_user uuid, p_match uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.sg_match_results; pl public.sg_match_players; c public.sg_reward_claims; s public.sg_saves; shots jsonb;
begin
  select * into r from public.sg_match_results where match_id = p_match;
  if not found then return jsonb_build_object('error', 'MATCH_NOT_FOUND'); end if;
  select * into pl from public.sg_match_players where match_id = p_match and user_id = p_user;
  if not found then return jsonb_build_object('error', 'NOT_MEMBER'); end if;
  select * into c from public.sg_reward_claims where match_id = p_match and user_id = p_user;
  if found then return jsonb_build_object('already', true, 'coins', c.coins, 'grant', c.grant_info, 'outcome', r.outcome, 'winner', r.winner); end if;
  select coalesce(jsonb_agg(jsonb_build_object('stroke', stroke_no, 'bonus', coalesce(result->'bonus', '[]'::jsonb)) order by stroke_no), '[]'::jsonb) into shots
    from public.sg_shots where match_id = p_match and user_id = p_user and status = 'committed';
  select * into s from public.sg_saves where user_id = p_user;
  return jsonb_build_object('already', false, 'outcome', r.outcome, 'winner', r.winner, 'summary', r.summary,
    'char_id', pl.char_id, 'holed', pl.holed, 'strokes', pl.strokes, 'result', pl.result, 'gp', pl.gp, 'shots', shots,
    'save', case when s.user_id is null then null else jsonb_build_object('rev', s.rev, 'data', s.data) end);
end $$;

-- 原子提交：領取紀錄（主鍵防重複）＋雲端存檔（樂觀鎖）同一交易；存檔版本不符時整筆回復，由 Edge Function 重試
create or replace function public.sg_claim_commit(p_user uuid, p_match uuid, p_coins int, p_grant jsonb, p_base_rev bigint, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.sg_reward_claims; s public.sg_saves; clean jsonb; nrev bigint;
begin
  perform pg_advisory_xact_lock(hashtext('sg_save:' || p_user));
  if not exists (select 1 from public.sg_match_results where match_id = p_match) then return jsonb_build_object('error', 'MATCH_NOT_FOUND'); end if;
  if not exists (select 1 from public.sg_match_players where match_id = p_match and user_id = p_user) then return jsonb_build_object('error', 'NOT_MEMBER'); end if;
  select * into c from public.sg_reward_claims where match_id = p_match and user_id = p_user;
  if found then return jsonb_build_object('already', true, 'granted', 0, 'coins', c.coins, 'grant', c.grant_info); end if;
  insert into public.sg_reward_claims (match_id, user_id, coins, grant_info) values (p_match, p_user, greatest(0, least(600, p_coins)), p_grant);
  if p_data is not null then
    select * into s from public.sg_saves where user_id = p_user;
    if not found or s.rev <> p_base_rev then raise exception 'SAVE_CONFLICT'; end if;
    clean := public.sg_save_sanitize(s.data, p_data);
    nrev := s.rev + 1;
    update public.sg_saves set rev = nrev, data = clean, updated_at = now() where user_id = p_user;
    return jsonb_build_object('granted', p_coins, 'grant', p_grant, 'rev', nrev, 'data', clean);
  end if;
  return jsonb_build_object('granted', p_coins, 'grant', p_grant);
end $$;

-- 存檔合理性檢查：帳號等級 1～1000（角色資料由 Edge Function 以共用規則驗證）
create or replace function public.sg_save_sanitize(p_old jsonb, p_new jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  coins bigint; lvl int; ex bigint; old_coins bigint; old_lvl int; ex_up int; items jsonb := '{}'::jsonb; k text; v jsonb;
begin
  if jsonb_typeof(p_new) <> 'object' then raise exception 'INVALID_SAVE'; end if;
  coins := coalesce((p_new->>'coins')::numeric, 0)::bigint;
  lvl := coalesce((p_new->>'level')::numeric, 1)::int;
  ex := coalesce((p_new->>'exp')::numeric, 0)::bigint;
  if coins < 0 or coins > 99999999 or lvl < 1 or lvl > 1000 or ex < 0 or ex > 10000000 then raise exception 'INVALID_SAVE'; end if;
  if p_old is not null then
    old_coins := coalesce((p_old->>'coins')::numeric, 0)::bigint;
    old_lvl := coalesce((p_old->>'level')::numeric, 1)::int;
    if coins - old_coins > 200000 or lvl - old_lvl > 50 then raise exception 'SUSPICIOUS_SAVE'; end if;
    -- 角色等級：單次上傳所有角色合計最多提升 60 級（離線成長須經合理性檢查才會成為雲端正式資料）
    if jsonb_typeof(p_new->'chars') = 'object' then
      select coalesce(sum(greatest(0, coalesce((n.value->>'level')::numeric, 1)::int - coalesce((p_old->'chars'->n.key->>'level')::numeric, 1)::int)), 0)
        into ex_up from jsonb_each(p_new->'chars') n;
      if ex_up > 60 then raise exception 'SUSPICIOUS_SAVE'; end if;
    end if;
  end if;
  if jsonb_typeof(p_new->'items') = 'object' then
    for k, v in select * from jsonb_each(p_new->'items') loop
      if jsonb_typeof(v) <> 'number' or (v::text)::numeric < 0 or (v::text)::numeric > 999 then raise exception 'INVALID_SAVE'; end if;
      items := items || jsonb_build_object(left(k, 24), floor((v::text)::numeric)::int);
    end loop;
  end if;
  return (p_new - 'settings') || jsonb_build_object('coins', coins, 'level', lvl, 'exp', ex, 'items', items,
    'name', left(coalesce(p_new->>'name', '飛天球手'), 16));
end $$;

do $$ declare f text; begin
  foreach f in array array['sg_match_start(uuid,uuid,int,jsonb,jsonb,jsonb,jsonb)', 'sg_shot_reserve(uuid,uuid,uuid,uuid,int,jsonb)',
    'sg_claim_prepare(uuid,uuid)', 'sg_claim_commit(uuid,uuid,int,jsonb,bigint,jsonb)', 'sg_save_sanitize(jsonb,jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
