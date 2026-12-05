-- Review only. This file is outside the migrations directory.
begin;
create schema nectellar_sync_api;
revoke all on schema nectellar_sync_api from public, anon, authenticated;
grant usage on schema nectellar_sync_api to authenticated;

create function nectellar_sync_api.sync_read(p_after bigint default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select nectellar_api.sync_read(p_after) $$;

create function nectellar_sync_api.sync_write(p_operation text, p_request_id uuid, p_payload jsonb)
returns jsonb language sql volatile security invoker set search_path = ''
as $$ select nectellar_api.sync_write(p_operation, p_request_id, p_payload) $$;

revoke all on function nectellar_sync_api.sync_read(bigint),
  nectellar_sync_api.sync_write(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function nectellar_sync_api.sync_read(bigint),
  nectellar_sync_api.sync_write(text, uuid, jsonb) to authenticated;
commit;
