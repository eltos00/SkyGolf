-- RLS 輔助函式移出 public（避免經由 /rest/v1/rpc 被呼叫），只給 authenticated 在 policy 內使用
create schema if not exists sg_private;
revoke all on schema sg_private from public, anon;
grant usage on schema sg_private to authenticated, service_role;
alter function public.sg_is_member(uuid) set schema sg_private;
alter function public.sg_match_room(uuid) set schema sg_private;
revoke all on function sg_private.sg_is_member(uuid) from public, anon;
revoke all on function sg_private.sg_match_room(uuid) from public, anon;
grant execute on function sg_private.sg_is_member(uuid) to authenticated, service_role;
grant execute on function sg_private.sg_match_room(uuid) to authenticated, service_role;
alter function sg_private.sg_is_member(uuid) set search_path = public;
alter function sg_private.sg_match_room(uuid) set search_path = public;
