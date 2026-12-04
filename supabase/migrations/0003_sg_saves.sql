-- 《飛天高球》雲端存檔與伺服器驗證獎勵
-- sg_saves：每個 Auth UID 一份私人存檔（訪客綁定後 UID 不變，存檔沿用）
-- sg_save_tx：推送交易 ID（防重複送出）
-- sg_reward_claims：線上對戰勝利獎勵領取紀錄（每場每人只能領一次，且必須是伺服器判定的勝者）
create table if not exists public.sg_saves (
  user_id uuid primary key references auth.users(id) on delete cascade,
  rev bigint not null default 0,
  data jsonb not null,
  device_id text,
  updated_at timestamptz not null default now()
);
create table if not exists public.sg_save_tx (
  tx_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  rev bigint not null,
  created_at timestamptz not null default now()
);
create table if not exists public.sg_reward_claims (
  match_id uuid not null references public.sg_matches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  coins int not null,
  created_at timestamptz not null default now(),
  primary key (match_id, user_id)
);
alter table public.sg_saves enable row level security;
alter table public.sg_save_tx enable row level security;
alter table public.sg_reward_claims enable row level security;

-- 玩家只能讀自己的私人存檔；寫入只能經過 Edge Function（service_role）
drop policy if exists sg_saves_self_select on public.sg_saves;
create policy sg_saves_self_select on public.sg_saves for select to authenticated using (user_id = auth.uid());
drop policy if exists sg_claims_self_select on public.sg_reward_claims;
create policy sg_claims_self_select on public.sg_reward_claims for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.sg_saves, public.sg_save_tx, public.sg_reward_claims from anon, authenticated;

-- 存檔合理性檢查：型別、上下限、單次增量上限（單人遊戲在玩家裝置上執行，伺服器只能擋明顯竄改）
create or replace function public.sg_save_sanitize(p_old jsonb, p_new jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  coins bigint; lvl int; ex bigint; old_coins bigint; old_lvl int; items jsonb := '{}'::jsonb; k text; v jsonb;
begin
  if jsonb_typeof(p_new) <> 'object' then raise exception 'INVALID_SAVE'; end if;
  coins := coalesce((p_new->>'coins')::numeric, 0)::bigint;
  lvl := coalesce((p_new->>'level')::numeric, 1)::int;
  ex := coalesce((p_new->>'exp')::numeric, 0)::bigint;
  if coins < 0 or coins > 99999999 or lvl < 1 or lvl > 100 or ex < 0 or ex > 10000000 then raise exception 'INVALID_SAVE'; end if;
  if p_old is not null then
    old_coins := coalesce((p_old->>'coins')::numeric, 0)::bigint;
    old_lvl := coalesce((p_old->>'level')::numeric, 1)::int;
    if coins - old_coins > 200000 or lvl - old_lvl > 10 then raise exception 'SUSPICIOUS_SAVE'; end if;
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

create or replace function public.sg_save_pull(p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('rev', rev, 'data', data, 'updated_at', updated_at) from public.sg_saves where user_id = p_user),
    jsonb_build_object('rev', 0, 'data', null, 'updated_at', null));
$$;

-- 推送：以 base_rev 做樂觀鎖。伺服器版本較新 → 回傳 conflict 與伺服器資料，絕不讓舊裝置覆蓋新進度
create or replace function public.sg_save_push(p_user uuid, p_base_rev bigint, p_data jsonb, p_tx uuid, p_device text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.sg_saves; clean jsonb; nrev bigint; t public.sg_save_tx;
begin
  perform pg_advisory_xact_lock(hashtext('sg_save:' || p_user));
  select * into t from public.sg_save_tx where tx_id = p_tx;
  if found then
    if t.user_id <> p_user then return jsonb_build_object('error', 'TX_CONFLICT'); end if;
    select * into s from public.sg_saves where user_id = p_user;
    return jsonb_build_object('state', 'ok', 'rev', s.rev, 'data', s.data, 'duplicate', true);
  end if;
  select * into s from public.sg_saves where user_id = p_user;
  if coalesce(s.rev, 0) <> coalesce(p_base_rev, 0) then
    return jsonb_build_object('state', 'conflict', 'rev', coalesce(s.rev, 0), 'data', s.data);
  end if;
  begin
    clean := public.sg_save_sanitize(s.data, p_data);
  exception when others then
    return jsonb_build_object('state', 'rejected', 'reason', sqlerrm, 'rev', coalesce(s.rev, 0), 'data', s.data);
  end;
  nrev := coalesce(s.rev, 0) + 1;
  insert into public.sg_saves (user_id, rev, data, device_id, updated_at) values (p_user, nrev, clean, left(p_device, 64), now())
  on conflict (user_id) do update set rev = nrev, data = clean, device_id = left(p_device, 64), updated_at = now();
  insert into public.sg_save_tx (tx_id, user_id, rev) values (p_tx, p_user, nrev);
  return jsonb_build_object('state', 'ok', 'rev', nrev, 'data', clean);
end $$;

-- 線上對戰勝利獎勵：伺服器確認勝者後才發放；已有雲端存檔時直接寫入雲端金幣
create or replace function public.sg_claim_online_reward(p_user uuid, p_match uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.sg_match_results; amount int; s public.sg_saves; nrev bigint; v_gp int; v_res text;
begin
  perform pg_advisory_xact_lock(hashtext('sg_save:' || p_user));
  select * into r from public.sg_match_results where match_id = p_match;
  if not found then return jsonb_build_object('error', 'MATCH_NOT_FOUND'); end if;
  if not exists (select 1 from public.sg_match_players where match_id = p_match and user_id = p_user) then return jsonb_build_object('error', 'NOT_MEMBER'); end if;
  -- 勝負獎勵＋技巧獎金轉換（每 10 GP＝1 金幣，上限 300）；中止的比賽或自己棄權不發放
  select coalesce((x->>'gp')::int, 0), coalesce(x->>'result', '') into v_gp, v_res
    from jsonb_array_elements(coalesce(r.summary->'players', '[]'::jsonb)) x where x->>'user_id' = p_user::text;
  if coalesce(r.summary->>'reason', '') = 'aborted' or v_res = 'FORFEIT' then amount := 0;
  else amount := (case when r.winner = p_user then 300 when r.outcome = 'draw' then 60 else 0 end) + least(300, greatest(0, coalesce(v_gp, 0)) / 10);
  end if;
  if exists (select 1 from public.sg_reward_claims where match_id = p_match and user_id = p_user) then
    return jsonb_build_object('granted', 0, 'already', true, 'outcome', r.outcome, 'winner', r.winner);
  end if;
  insert into public.sg_reward_claims (match_id, user_id, coins) values (p_match, p_user, amount);
  select * into s from public.sg_saves where user_id = p_user;
  if found and amount > 0 then
    nrev := s.rev + 1;
    update public.sg_saves set rev = nrev, updated_at = now(),
      data = jsonb_set(data, '{coins}', to_jsonb(least(99999999, coalesce((data->>'coins')::bigint, 0) + amount))) where user_id = p_user;
    select * into s from public.sg_saves where user_id = p_user;
    return jsonb_build_object('granted', amount, 'gp', coalesce(v_gp, 0), 'outcome', r.outcome, 'winner', r.winner, 'rev', s.rev, 'data', s.data);
  end if;
  return jsonb_build_object('granted', amount, 'gp', coalesce(v_gp, 0), 'outcome', r.outcome, 'winner', r.winner);
end $$;

-- 公開資料：暱稱、出戰角色（不含電子信箱）
create or replace function public.sg_profile_set(p_user uuid, p_nick text, p_char text)
returns void language sql security definer set search_path = public as $$
  insert into public.sg_profiles (id, nickname, char_id, updated_at) values (p_user, left(p_nick, 16), coalesce(p_char, 'haneu'), now())
  on conflict (id) do update set nickname = left(p_nick, 16), char_id = coalesce(p_char, public.sg_profiles.char_id), updated_at = now();
$$;

do $$ declare f text; begin
  foreach f in array array['sg_save_sanitize(jsonb,jsonb)', 'sg_save_pull(uuid)', 'sg_save_push(uuid,bigint,jsonb,uuid,text)', 'sg_claim_online_reward(uuid,uuid)', 'sg_profile_set(uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
