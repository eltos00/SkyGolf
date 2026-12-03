-- 《飛天高球 Sky Golf》線上對戰：核心資料表、RLS、原子化 RPC
-- 原則：
--  * 玩家（anon／authenticated）只能「讀取」自己所在房間的資料，以及讀寫自己的個人資料
--  * 球位、桿數、回合、勝負等權威資料，只能由 Edge Functions（service_role）透過下方 RPC 修改
--  * 每場比賽以 pg_advisory_xact_lock 序列化，擊球以 shot_id 冪等，turn_id／version 防止過期請求

create extension if not exists pgcrypto;

-- ---------- 資料表 ----------
create table if not exists public.sg_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '球手' check (char_length(nickname) between 1 and 16),
  char_id text not null default 'haneu' check (char_length(char_id) <= 24),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sg_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  host_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished', 'closed')),
  is_public boolean not null default false,
  course_id text not null default 'bihai',
  hole_idx int not null default 0,
  max_players int not null default 2 check (max_players between 2 and 4),
  current_match uuid,
  created_at timestamptz not null default now(),
  last_activity timestamptz not null default now()
);
create index if not exists sg_rooms_public_idx on public.sg_rooms (is_public, status, last_activity desc);

create table if not exists public.sg_room_members (
  room_id uuid not null references public.sg_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seat smallint not null,
  nickname text not null,
  char_id text not null,
  ready boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (room_id, user_id),
  unique (room_id, seat)
);
create index if not exists sg_room_members_user_idx on public.sg_room_members (user_id);

create table if not exists public.sg_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.sg_rooms(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'finished', 'aborted')),
  version int not null default 1,
  turn_user uuid,
  turn_id uuid,
  course_id text not null,
  hole_idx int not null,
  par int not null,
  wind jsonb not null,            -- {dir, speed}
  tee jsonb not null,             -- [x,y,z]
  cup jsonb not null,             -- {x,y,z}
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists sg_matches_room_idx on public.sg_matches (room_id, created_at desc);

create table if not exists public.sg_match_players (
  match_id uuid not null references public.sg_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seat smallint not null,
  nickname text not null,
  char_id text not null,
  ball jsonb not null,
  strokes int not null default 0,
  done boolean not null default false,
  holed boolean not null default false,
  result text,
  primary key (match_id, user_id)
);

create table if not exists public.sg_shots (
  id uuid primary key,                       -- 客戶端產生的 shot_id（重送時沿用，保證只計算一次）
  match_id uuid not null references public.sg_matches(id) on delete cascade,
  turn_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  stroke_no int not null,
  input jsonb not null,
  start_pos jsonb not null,
  result jsonb,
  status text not null default 'reserved' check (status in ('reserved', 'committed', 'failed')),
  created_at timestamptz not null default now(),
  committed_at timestamptz
);
-- 同一回合只能有一個有效擊球
create unique index if not exists sg_shots_one_per_turn on public.sg_shots (match_id, turn_id) where status <> 'failed';

create table if not exists public.sg_match_events (
  id bigserial primary key,
  room_id uuid not null references public.sg_rooms(id) on delete cascade,
  match_id uuid,
  version int,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists sg_match_events_room_idx on public.sg_match_events (room_id, id);

create table if not exists public.sg_match_results (
  match_id uuid primary key references public.sg_matches(id) on delete cascade,
  room_id uuid not null references public.sg_rooms(id) on delete cascade,
  winner uuid,
  outcome text not null,           -- 'win' | 'draw' | 'aborted'
  summary jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.sg_rate_limits (
  user_id uuid not null,
  action text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (user_id, action, window_start)
);

create table if not exists public.sg_request_stats (
  day date not null,
  fn text not null,
  action text not null,
  count bigint not null default 0,
  primary key (day, fn, action)
);

-- ---------- RLS ----------
alter table public.sg_profiles enable row level security;
alter table public.sg_rooms enable row level security;
alter table public.sg_room_members enable row level security;
alter table public.sg_matches enable row level security;
alter table public.sg_match_players enable row level security;
alter table public.sg_shots enable row level security;
alter table public.sg_match_events enable row level security;
alter table public.sg_match_results enable row level security;
alter table public.sg_rate_limits enable row level security;
alter table public.sg_request_stats enable row level security;

-- 是否為房間成員（security definer 避免 RLS 遞迴）
create or replace function public.sg_is_member(p_room uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.sg_room_members m where m.room_id = p_room and m.user_id = auth.uid());
$$;
revoke all on function public.sg_is_member(uuid) from public;
grant execute on function public.sg_is_member(uuid) to authenticated;

create or replace function public.sg_match_room(p_match uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select room_id from public.sg_matches where id = p_match;
$$;
revoke all on function public.sg_match_room(uuid) from public;
grant execute on function public.sg_match_room(uuid) to authenticated;

drop policy if exists sg_profiles_self_select on public.sg_profiles;
create policy sg_profiles_self_select on public.sg_profiles for select to authenticated using (id = auth.uid());
drop policy if exists sg_profiles_self_insert on public.sg_profiles;
create policy sg_profiles_self_insert on public.sg_profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists sg_profiles_self_update on public.sg_profiles;
create policy sg_profiles_self_update on public.sg_profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists sg_rooms_member_select on public.sg_rooms;
create policy sg_rooms_member_select on public.sg_rooms for select to authenticated using (public.sg_is_member(id));
drop policy if exists sg_members_member_select on public.sg_room_members;
create policy sg_members_member_select on public.sg_room_members for select to authenticated using (public.sg_is_member(room_id));
drop policy if exists sg_matches_member_select on public.sg_matches;
create policy sg_matches_member_select on public.sg_matches for select to authenticated using (public.sg_is_member(room_id));
drop policy if exists sg_players_member_select on public.sg_match_players;
create policy sg_players_member_select on public.sg_match_players for select to authenticated using (public.sg_is_member(public.sg_match_room(match_id)));
drop policy if exists sg_shots_member_select on public.sg_shots;
create policy sg_shots_member_select on public.sg_shots for select to authenticated using (status = 'committed' and public.sg_is_member(public.sg_match_room(match_id)));
drop policy if exists sg_events_member_select on public.sg_match_events;
create policy sg_events_member_select on public.sg_match_events for select to authenticated using (public.sg_is_member(room_id));
drop policy if exists sg_results_member_select on public.sg_match_results;
create policy sg_results_member_select on public.sg_match_results for select to authenticated using (public.sg_is_member(room_id));
-- sg_rate_limits／sg_request_stats：不開任何 policy（僅 service_role 可用）
-- 權威資料表不建立 insert／update／delete policy：玩家無法直接修改球位、桿數、回合、勝負

-- 個人資料只允許改暱稱與角色
revoke update on public.sg_profiles from authenticated;
grant update (nickname, char_id, updated_at) on public.sg_profiles to authenticated;

-- ---------- Realtime：只發布事件表（RLS 對 postgres_changes 生效，非成員收不到） ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.sg_match_events; exception when duplicate_object then null; end;
  end if;
end $$;

-- ---------- 頻率限制（原子化計數） ----------
create or replace function public.sg_rate_hit(p_user uuid, p_action text, p_limit int, p_window_sec int)
returns boolean language plpgsql security definer set search_path = public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_sec) * p_window_sec); c int;
begin
  insert into public.sg_rate_limits (user_id, action, window_start, count) values (p_user, p_action, w, 1)
  on conflict (user_id, action, window_start) do update set count = public.sg_rate_limits.count + 1
  returning count into c;
  return c <= p_limit;
end $$;

create or replace function public.sg_stat_hit(p_fn text, p_action text)
returns void language sql security definer set search_path = public as $$
  insert into public.sg_request_stats (day, fn, action, count) values (current_date, p_fn, p_action, 1)
  on conflict (day, fn, action) do update set count = public.sg_request_stats.count + 1;
$$;

-- ---------- 事件（版本號＋寫入，供 Realtime 通知與斷線補齊） ----------
create or replace function public.sg_emit(p_room uuid, p_match uuid, p_version int, p_type text, p_payload jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.sg_match_events (room_id, match_id, version, type, payload) values (p_room, p_match, p_version, p_type, p_payload);
  update public.sg_rooms set last_activity = now() where id = p_room;
$$;

-- ---------- 房間 ----------
create or replace function public.sg_room_snapshot(p_room uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'room', to_jsonb(r) - 'host_id' || jsonb_build_object('host_id', r.host_id),
    'members', coalesce((select jsonb_agg(to_jsonb(m) order by m.seat) from public.sg_room_members m where m.room_id = r.id), '[]'::jsonb),
    'lastEventId', coalesce((select max(id) from public.sg_match_events e where e.room_id = r.id), 0)
  ) from public.sg_rooms r where r.id = p_room;
$$;

create or replace function public.sg_room_create(p_user uuid, p_nick text, p_char text, p_public boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_code text; v_room uuid; i int := 0; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  -- 一名玩家同時只能在一個進行中的房間
  delete from public.sg_room_members m using public.sg_rooms r
    where m.room_id = r.id and m.user_id = p_user and r.status in ('finished', 'closed');
  if exists (select 1 from public.sg_room_members m join public.sg_rooms r on r.id = m.room_id where m.user_id = p_user and r.status in ('waiting', 'playing')) then
    return jsonb_build_object('error', 'ALREADY_IN_ROOM');
  end if;
  loop
    v_code := '';
    for j in 1..6 loop v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    exit when not exists (select 1 from public.sg_rooms where code = v_code);
    i := i + 1; if i > 20 then return jsonb_build_object('error', 'CODE_EXHAUSTED'); end if;
  end loop;
  insert into public.sg_rooms (code, host_id, is_public) values (v_code, p_user, coalesce(p_public, false)) returning id into v_room;
  insert into public.sg_room_members (room_id, user_id, seat, nickname, char_id) values (v_room, p_user, 0, p_nick, p_char);
  perform public.sg_emit(v_room, null, null, 'member_join', jsonb_build_object('user_id', p_user, 'nickname', p_nick, 'seat', 0));
  return public.sg_room_snapshot(v_room);
end $$;

create or replace function public.sg_room_join(p_user uuid, p_code text, p_nick text, p_char text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.sg_rooms; v_seat int; n int;
begin
  select * into r from public.sg_rooms where code = upper(p_code);
  if not found then return jsonb_build_object('error', 'ROOM_NOT_FOUND'); end if;
  perform pg_advisory_xact_lock(hashtext('sg_room:' || r.id));
  if exists (select 1 from public.sg_room_members where room_id = r.id and user_id = p_user) then
    update public.sg_room_members set nickname = p_nick, char_id = p_char, last_seen = now() where room_id = r.id and user_id = p_user;
    return public.sg_room_snapshot(r.id);               -- 重新加入（重新整理頁面）
  end if;
  if r.status <> 'waiting' then return jsonb_build_object('error', 'ROOM_NOT_WAITING'); end if;
  select count(*) into n from public.sg_room_members where room_id = r.id;
  if n >= r.max_players then return jsonb_build_object('error', 'ROOM_FULL'); end if;
  if exists (select 1 from public.sg_room_members m join public.sg_rooms x on x.id = m.room_id where m.user_id = p_user and x.status in ('waiting', 'playing')) then
    return jsonb_build_object('error', 'ALREADY_IN_ROOM');
  end if;
  select min(s) into v_seat from generate_series(0, r.max_players - 1) s where s not in (select seat from public.sg_room_members where room_id = r.id);
  insert into public.sg_room_members (room_id, user_id, seat, nickname, char_id) values (r.id, p_user, v_seat, p_nick, p_char);
  perform public.sg_emit(r.id, null, null, 'member_join', jsonb_build_object('user_id', p_user, 'nickname', p_nick, 'seat', v_seat));
  return public.sg_room_snapshot(r.id);
end $$;

create or replace function public.sg_room_ready(p_user uuid, p_room uuid, p_ready boolean, p_char text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('sg_room:' || p_room));
  update public.sg_room_members set ready = p_ready, char_id = coalesce(p_char, char_id), last_seen = now() where room_id = p_room and user_id = p_user;
  if not found then return jsonb_build_object('error', 'NOT_MEMBER'); end if;
  perform public.sg_emit(p_room, null, null, 'member_ready', jsonb_build_object('user_id', p_user, 'ready', p_ready, 'char_id', p_char));
  return public.sg_room_snapshot(p_room);
end $$;

-- 結束比賽並寫入結果（呼叫端需已持有比賽鎖）
create or replace function public.sg_finish_match(p_match uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m public.sg_matches; w uuid; best int; cnt int; summary jsonb;
begin
  select * into m from public.sg_matches where id = p_match;
  if m.status <> 'active' then return; end if;
  select min(case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) into best from public.sg_match_players where match_id = p_match;
  select count(*) into cnt from public.sg_match_players where match_id = p_match and (case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) = best;
  if cnt = 1 then select user_id into w from public.sg_match_players where match_id = p_match and (case when result = 'FORFEIT' then 100000 when holed then strokes else 99 + strokes end) = best; end if;
  select jsonb_agg(jsonb_build_object('user_id', user_id, 'nickname', nickname, 'char_id', char_id, 'strokes', strokes, 'holed', holed, 'result', result) order by seat) into summary
    from public.sg_match_players where match_id = p_match;
  update public.sg_matches set status = case when p_reason = 'aborted' then 'aborted' else 'finished' end, finished_at = now(), version = version + 1, turn_user = null, turn_id = null where id = p_match;
  insert into public.sg_match_results (match_id, room_id, winner, outcome, summary)
    values (p_match, m.room_id, w, case when w is null then 'draw' else 'win' end, jsonb_build_object('players', summary, 'reason', p_reason))
    on conflict (match_id) do nothing;
  update public.sg_rooms set status = 'finished' where id = m.room_id;
  update public.sg_room_members set ready = false where room_id = m.room_id;
  perform public.sg_emit(m.room_id, p_match, m.version + 1, 'match_finish', jsonb_build_object('winner', w, 'players', summary, 'reason', p_reason));
end $$;

create or replace function public.sg_room_leave(p_user uuid, p_room uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.sg_rooms; nxt uuid; mid uuid;
begin
  select * into r from public.sg_rooms where id = p_room;
  if not found then return jsonb_build_object('ok', true); end if;
  perform pg_advisory_xact_lock(hashtext('sg_room:' || p_room));
  -- 比賽中離開＝棄權
  select id into mid from public.sg_matches where room_id = p_room and status = 'active' order by created_at desc limit 1;
  if mid is not null and exists (select 1 from public.sg_match_players where match_id = mid and user_id = p_user) then
    perform pg_advisory_xact_lock(hashtext('sg_match:' || mid));
    update public.sg_match_players set done = true, holed = false, result = 'FORFEIT' where match_id = mid and user_id = p_user;
    perform public.sg_finish_match(mid, 'forfeit');
  end if;
  delete from public.sg_room_members where room_id = p_room and user_id = p_user;
  perform public.sg_emit(p_room, null, null, 'member_leave', jsonb_build_object('user_id', p_user));
  if not exists (select 1 from public.sg_room_members where room_id = p_room) then
    update public.sg_rooms set status = 'closed' where id = p_room;
  elsif r.host_id = p_user then
    select user_id into nxt from public.sg_room_members where room_id = p_room order by seat limit 1;
    update public.sg_rooms set host_id = nxt where id = p_room;
    perform public.sg_emit(p_room, null, null, 'host_change', jsonb_build_object('host_id', nxt));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- 開始（或再戰）：所有成員就緒且人數 ≥ 2；球場資料（標準桿、發球台、球洞、風）由 Edge Function 依球場檔計算後傳入
create or replace function public.sg_match_start(p_user uuid, p_room uuid, p_par int, p_tee jsonb, p_cup jsonb, p_wind jsonb)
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
  insert into public.sg_match_players (match_id, user_id, seat, nickname, char_id, ball)
    select mid, user_id, seat, nickname, char_id, p_tee from public.sg_room_members where room_id = p_room;
  update public.sg_rooms set status = 'playing', current_match = mid where id = p_room;
  perform public.sg_emit(p_room, mid, 1, 'match_start', jsonb_build_object('match_id', mid, 'turn_user', first_user, 'turn_id', tid));
  return jsonb_build_object('match_id', mid);
end $$;

-- ---------- 擊球：預留 → （Edge Function 計算，不持有鎖）→ 正式提交 ----------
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
      return jsonb_build_object('state', 'reserved', 'start_pos', s.start_pos, 'input', s.input, 'char_id', pl.char_id, 'wind', m.wind, 'course_id', m.course_id, 'hole_idx', m.hole_idx, 'strokes', pl.strokes, 'par', m.par);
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
  return jsonb_build_object('state', 'reserved', 'start_pos', pl.ball, 'input', p_input, 'char_id', pl.char_id, 'wind', m.wind, 'course_id', m.course_id, 'hole_idx', m.hole_idx, 'strokes', pl.strokes, 'par', m.par);
end $$;

-- p_outcome：{ final:[x,y,z], strokesAdded, holed, end, grade, distance, res:{samples, sampleDt, events, duration, ...} }
create or replace function public.sg_shot_commit(p_shot uuid, p_outcome jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.sg_shots; m public.sg_matches; pl public.sg_match_players; v_strokes int; v_done boolean; v_holed boolean; v_res text;
  nxt uuid; ntid uuid; nver int; cx float8; cz float8; finished boolean := false; payload jsonb;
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
  update public.sg_match_players set ball = p_outcome->'final', strokes = v_strokes, holed = v_holed, done = v_done, result = v_res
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
    'strokes', v_strokes, 'done', v_done, 'holed', v_holed, 'result', v_res, 'next_turn_user', nxt, 'next_turn_id', ntid);
  perform public.sg_emit(m.room_id, s.match_id, nver, 'shot', payload);
  if finished then perform public.sg_finish_match(s.match_id, 'complete'); end if;
  return jsonb_build_object('state', 'committed', 'result', p_outcome, 'version', nver, 'next_turn_user', nxt, 'next_turn_id', ntid, 'finished', finished, 'event', payload);
end $$;

create or replace function public.sg_shot_fail(p_shot uuid)
returns void language sql security definer set search_path = public as $$
  update public.sg_shots set status = 'failed' where id = p_shot and status = 'reserved';
$$;

-- 權威快照：房間、成員、比賽、球員、最近事件 id（斷線重連後以此為準）
create or replace function public.sg_match_snapshot(p_room uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.sg_room_snapshot(p_room) || jsonb_build_object(
    'match', (select to_jsonb(m) from public.sg_matches m where m.room_id = p_room order by created_at desc limit 1),
    'players', coalesce((select jsonb_agg(to_jsonb(p) order by p.seat) from public.sg_match_players p
        where p.match_id = (select id from public.sg_matches where room_id = p_room order by created_at desc limit 1)), '[]'::jsonb),
    'result', (select to_jsonb(x) from public.sg_match_results x where x.room_id = p_room order by created_at desc limit 1)
  );
$$;

-- 清理：2 小時無活動的房間關閉、7 天前的資料刪除
create or replace function public.sg_cleanup()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.sg_rooms set status = 'closed' where status in ('waiting', 'finished') and last_activity < now() - interval '2 hours';
  update public.sg_matches set status = 'aborted', finished_at = now() where status = 'active' and created_at < now() - interval '6 hours';
  delete from public.sg_rooms where status = 'closed' and last_activity < now() - interval '7 days';
  delete from public.sg_rate_limits where window_start < now() - interval '1 day';
end $$;

-- 所有變更型 RPC 只允許 service_role（Edge Functions）呼叫
do $$ declare f text; begin
  foreach f in array array[
    'sg_rate_hit(uuid,text,int,int)', 'sg_stat_hit(text,text)', 'sg_emit(uuid,uuid,int,text,jsonb)', 'sg_room_snapshot(uuid)',
    'sg_room_create(uuid,text,text,boolean)', 'sg_room_join(uuid,text,text,text)', 'sg_room_ready(uuid,uuid,boolean,text)',
    'sg_finish_match(uuid,text)', 'sg_room_leave(uuid,uuid)', 'sg_match_start(uuid,uuid,int,jsonb,jsonb,jsonb)',
    'sg_shot_reserve(uuid,uuid,uuid,uuid,int,jsonb)', 'sg_shot_commit(uuid,jsonb)', 'sg_shot_fail(uuid)', 'sg_match_snapshot(uuid)', 'sg_cleanup()'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
