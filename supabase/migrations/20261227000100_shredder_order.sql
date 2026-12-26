begin;

-- The order is independent of task edits and history, and is applied atomically.
create table nectellar_private.shredder_order (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete restrict,
  ids jsonb not null check (jsonb_typeof(ids) = 'array' and jsonb_array_length(ids) <= 10000),
  revision bigint not null check (revision > 0)
);
alter table nectellar_private.shredder_order enable row level security;
alter table nectellar_private.shredder_order force row level security;
revoke all on nectellar_private.shredder_order from public, anon, authenticated;
grant select, insert (ids,revision), update (ids,revision) on nectellar_private.shredder_order to authenticated;
create policy own_order on nectellar_private.shredder_order for all to authenticated
  using (owner_id = (select auth.uid()) and (select auth.jwt()->>'is_anonymous') is distinct from 'true')
  with check (owner_id = (select auth.uid()) and (select auth.jwt()->>'is_anonymous') is distinct from 'true');
create trigger order_sync after insert or update on nectellar_private.shredder_order
  for each row execute function nectellar_private.track_sync_change('shredder');

alter function nectellar_api.sync_read(bigint) rename to sync_read_v1;
create function nectellar_api.sync_read(p_after bigint default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  result jsonb := nectellar_api.sync_read_v1(p_after);
  ordering jsonb;
begin
  if result->'data' ? 'shredder' then
    select jsonb_build_object('ids',ids,'revision',revision::text) into ordering
      from nectellar_private.shredder_order where owner_id = auth.uid();
    if ordering is not null then
      result := jsonb_set(result,'{data,shredder,order}',ordering);
    end if;
  end if;
  return result;
end
$$;

alter function nectellar_api.sync_write(text,uuid,jsonb) rename to sync_write_v2;
create function nectellar_api.sync_write(p_operation text,p_request_id uuid,p_payload jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  caller uuid;
  expected bigint;
  current_revision bigint;
  fingerprint bytea;
  receipt nectellar_private.mutation_receipts%rowtype;
  reply jsonb;
  ordered jsonb := p_payload->'ids';
begin
  if p_operation is distinct from 'task.order' then
    return nectellar_api.sync_write_v2(p_operation,p_request_id,p_payload);
  end if;
  caller := nectellar_private.sync_member();
  if p_request_id is null or jsonb_typeof(ordered) is distinct from 'array'
    or (p_payload->>'revision') is null or (p_payload->>'revision') !~ '^(0|[1-9][0-9]{0,17})$'
    or p_payload - array['revision','ids'] <> '{}'::jsonb then raise sqlstate 'PT422'; end if;
  if jsonb_array_length(ordered) > 10000 then raise sqlstate 'PT422'; end if;
  expected := (p_payload->>'revision')::bigint;
  perform pg_advisory_xact_lock(hashtextextended(caller::text,0));
  fingerprint := sha256(convert_to(jsonb_build_array(p_operation,p_payload)::text,'UTF8'));
  insert into nectellar_private.mutation_receipts(request_id,operation,payload_hash)
    values(p_request_id,p_operation,fingerprint) on conflict(owner_id,request_id) do nothing;
  if not found then
    select * into strict receipt from nectellar_private.mutation_receipts where owner_id=caller and request_id=p_request_id;
    if receipt.payload_hash <> fingerprint or receipt.operation <> p_operation then raise sqlstate 'PT409'; end if;
    return receipt.result;
  end if;
  select revision into current_revision from nectellar_private.shredder_order where owner_id=caller for update;
  if coalesce(current_revision,0) <> expected then raise sqlstate 'PT409'; end if;
  if exists (select 1 from jsonb_array_elements(ordered) as row(value) where jsonb_typeof(row.value) <> 'string')
    or (select count(distinct item.id) from jsonb_array_elements_text(ordered) as item(id)
      join nectellar_private.shredder_tasks t on t.id=item.id and t.owner_id=caller) <> jsonb_array_length(ordered)
  then raise sqlstate 'PT422'; end if;
  insert into nectellar_private.shredder_order(ids,revision) values(ordered,expected+1)
    on conflict(owner_id) do update set ids=excluded.ids, revision=excluded.revision;
  reply := jsonb_build_object('revision',(expected+1)::text);
  update nectellar_private.mutation_receipts set result=reply where owner_id=caller and request_id=p_request_id;
  return reply;
end
$$;
revoke all on function nectellar_api.sync_read(bigint), nectellar_api.sync_write(text,uuid,jsonb) from public, anon;
grant execute on function nectellar_api.sync_read(bigint), nectellar_api.sync_write(text,uuid,jsonb) to authenticated;
commit;
