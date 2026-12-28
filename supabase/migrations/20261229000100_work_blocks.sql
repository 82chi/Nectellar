begin;

create or replace function nectellar_private.valid_shreds(items jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  item jsonb;
begin
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 200 then return false; end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) <> 'object' or not (item ?& array['id','title','completed'])
      or item - array['id','title','completed','startTime','endTime'] <> '{}'::jsonb
      or jsonb_typeof(item->'id') <> 'string' or length(btrim(item->>'id')) not between 1 and 200
      or jsonb_typeof(item->'title') <> 'string' or length(btrim(item->>'title')) not between 1 and 500
      or jsonb_typeof(item->'completed') <> 'boolean' then return false; end if;
    if item ? 'startTime' or item ? 'endTime' then
      if not (item ?& array['startTime','endTime'])
        or jsonb_typeof(item->'startTime') <> 'string' or jsonb_typeof(item->'endTime') <> 'string'
        or item->>'startTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or item->>'endTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or item->>'startTime' >= item->>'endTime' then return false; end if;
    end if;
  end loop;
  return (select count(distinct value->>'id') from jsonb_array_elements(items)) = jsonb_array_length(items);
end
$$;
revoke all on function nectellar_private.valid_shreds(jsonb) from public, anon;
grant execute on function nectellar_private.valid_shreds(jsonb) to authenticated;
alter table nectellar_private.orbit_events
  add column shreds jsonb not null default '[]'::jsonb;
grant insert (shreds), update (shreds) on nectellar_private.orbit_events to authenticated;
alter table nectellar_private.orbit_events add constraint orbit_checks_valid
  check (nectellar_private.valid_shreds(shreds));

-- The task.order wrapper already delegates record writes to sync_write_v2.
-- Older clients omit shreds, so their updates preserve the stored checklist.
create or replace function nectellar_api.sync_write_v2(p_operation text,p_request_id uuid,p_payload jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  caller uuid;
  rec jsonb;
  item jsonb;
  target_id text := p_payload->>'id';
  expected bigint;
  current_rev bigint;
  stamp timestamptz;
  fingerprint bytea;
  reply jsonb;
  receipt nectellar_private.mutation_receipts%rowtype;
begin
  if p_operation not in ('orbit.record','task.record') then
    return nectellar_api.sync_write_v1(p_operation,p_request_id,p_payload);
  end if;
  caller := nectellar_private.sync_member();
  if p_request_id is null or target_id is null or length(target_id) not between 1 and 200
    or (p_payload->>'revision') is null or (p_payload->>'revision') !~ '^(0|[1-9][0-9]{0,17})$'
    or not (p_payload ? 'value') then
    raise sqlstate 'PT422' using message='Invalid record envelope';
  end if;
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
  if p_operation='orbit.record' then
    select revision into current_rev from nectellar_private.orbit_events where owner_id=caller and id=target_id for update;
  else
    select revision into current_rev from nectellar_private.shredder_tasks where owner_id=caller and id=target_id for update;
  end if;
  if coalesce(current_rev,0) <> expected then raise sqlstate 'PT409'; end if;
  if p_operation='orbit.record' and p_payload->'value'='null'::jsonb and current_rev is not null then
    update nectellar_private.orbit_events set deleted_at=now(),revision=revision+1 where owner_id=caller and id=target_id;
  else
    rec := case when p_operation='orbit.record' then p_payload#>'{value,event}' else p_payload#>'{value,task}' end;
    if (rec->>'id') is distinct from target_id then raise sqlstate 'PT422'; end if;
    stamp := (rec->>'updatedAt')::timestamptz;
    if p_operation='orbit.record' then
      insert into nectellar_private.orbit_events as e
        (id,title,start_date,end_date,all_day,start_time,end_time,color,memo,shreds,created_at,updated_at)
      values(target_id,rec->>'title',nectellar_private.date_key(rec->>'startDate'),nectellar_private.date_key(rec->>'endDate'),
        (rec->>'allDay')::boolean,nectellar_private.time_key(rec->>'startTime'),nectellar_private.time_key(rec->>'endTime'),
        rec->>'color',rec->>'memo',coalesce(rec->'shreds','[]'::jsonb),(rec->>'createdAt')::timestamptz,stamp)
      on conflict(owner_id,id) do update set title=excluded.title,start_date=excluded.start_date,end_date=excluded.end_date,
        all_day=excluded.all_day,start_time=excluded.start_time,end_time=excluded.end_time,color=excluded.color,memo=excluded.memo,
        shreds=case when rec ? 'shreds' then excluded.shreds else e.shreds end,
        updated_at=excluded.updated_at,revision=e.revision+1 where e.deleted_at is null;
      if not found then raise sqlstate 'PT409'; end if;
    else
      if jsonb_typeof(p_payload#>'{value,history}') is distinct from 'array' then raise sqlstate 'PT422'; end if;
      insert into nectellar_private.shredder_tasks as t
        (id,title,memo,shreds,status,starred,due_date,due_time,current_completion_id,created_at,updated_at,deleted_at)
      values(target_id,rec->>'title',coalesce(rec->>'memo',''),coalesce(rec->'shreds','[]'::jsonb),rec->>'status',(rec->>'starred')::boolean,
        nectellar_private.date_key(rec#>>'{due,date}'),nectellar_private.time_key(rec#>>'{due,time}'),
        rec->>'currentCompletionId',(rec->>'createdAt')::timestamptz,stamp,(rec->>'deletedAt')::timestamptz)
      on conflict(owner_id,id) do update set title=excluded.title,memo=excluded.memo,
        shreds=case when rec ? 'shreds' then excluded.shreds else t.shreds end,
        status=excluded.status,
        starred=excluded.starred,due_date=excluded.due_date,due_time=excluded.due_time,current_completion_id=excluded.current_completion_id,
        updated_at=excluded.updated_at,deleted_at=excluded.deleted_at,revision=t.revision+1 where t.deleted_at is null;
      if not found then raise sqlstate 'PT409'; end if;
      for item in select h from jsonb_array_elements(p_payload#>'{value,history}') h order by h->>'kind' loop
        if item->>'taskId' is distinct from target_id then raise sqlstate 'PT422'; end if;
        insert into nectellar_private.shredder_history(id,task_id,kind,occurred_at,from_status,to_status,title_snapshot,starred_snapshot,completion_id,undo_until)
          values(item->>'id',target_id,item->>'kind',(item->>'occurredAt')::timestamptz,item->>'from',item->>'to',item->>'title',
            (item->>'starred')::boolean,item->>'completionId',
            case when item->>'kind'='completed' then (item->>'occurredAt')::timestamptz+interval '3 seconds' end)
          on conflict(owner_id,id) do nothing;
        if not found and not exists(select 1 from nectellar_private.shredder_history h where h.owner_id=caller
          and h.id=item->>'id' and h.task_id=target_id and h.voided_at is null and h.kind=item->>'kind'
          and h.occurred_at=(item->>'occurredAt')::timestamptz and h.from_status is not distinct from (item->>'from')
          and h.to_status is not distinct from (item->>'to') and h.completion_id is not distinct from (item->>'completionId')
          and h.title_snapshot is not distinct from (item->>'title') and h.starred_snapshot is not distinct from (item->>'starred')::boolean) then
          raise sqlstate 'PT409';
        end if;
      end loop;
      -- Only a valid local Undo may remove an acknowledged completion.
      update nectellar_private.shredder_history h set voided_at=stamp where owner_id=caller and task_id=target_id and voided_at is null
        and not exists(select 1 from jsonb_array_elements(p_payload#>'{value,history}') as entries(entry) where entries.entry->>'id'=h.id);
    end if;
  end if;
  reply := jsonb_build_object('revision',(expected+1)::text);
  update nectellar_private.mutation_receipts set result=reply where owner_id=caller and request_id=p_request_id;
  return reply;
end
$$;
create or replace function nectellar_api.cloud_read(p_resource text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  caller uuid := nectellar_private.require_user();
  result jsonb;
begin
  if p_resource = 'orbit' then
    select jsonb_build_object('events', coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'startDate', to_char(e.start_date,'YYYY-MM-DD'), 'endDate', to_char(e.end_date,'YYYY-MM-DD'),
      'allDay', e.all_day, 'startTime', to_char(e.start_time,'HH24:MI'), 'endTime', to_char(e.end_time,'HH24:MI'),
      'color', e.color, 'memo', e.memo, 'shreds', e.shreds, 'revision', e.revision::text,
      'createdAt', nectellar_private.utc_iso(e.created_at), 'updatedAt', nectellar_private.utc_iso(e.updated_at)
    ) order by e.start_date, e.id), '[]'::jsonb)) into result
    from nectellar_private.orbit_events e where e.owner_id = caller and e.deleted_at is null;
  elsif p_resource = 'shredder' then
    select jsonb_build_object(
      'tasks', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'memo', t.memo, 'shreds', t.shreds, 'status', t.status, 'starred', t.starred,
        'due', case when t.due_date is not null then jsonb_build_object('date', to_char(t.due_date,'YYYY-MM-DD'), 'time', to_char(t.due_time,'HH24:MI')) end,
        'currentCompletionId', t.current_completion_id, 'revision', t.revision::text,
        'createdAt', nectellar_private.utc_iso(t.created_at), 'updatedAt', nectellar_private.utc_iso(t.updated_at),
        'deletedAt', nectellar_private.utc_iso(t.deleted_at)
      ) order by t.id), '[]'::jsonb) from nectellar_private.shredder_tasks t where t.owner_id = caller),
      'history', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', h.id, 'taskId', h.task_id, 'kind', h.kind, 'occurredAt', nectellar_private.utc_iso(h.occurred_at)
      ) || case when h.kind = 'completed' then jsonb_build_object(
        'from', h.from_status, 'title', h.title_snapshot, 'starred', h.starred_snapshot, 'undoUntil', nectellar_private.utc_iso(h.undo_until)
      ) else jsonb_build_object('completionId', h.completion_id, 'to', h.to_status) end
      order by h.occurred_at desc, h.id), '[]'::jsonb)
        from nectellar_private.shredder_history h where h.owner_id = caller and h.voided_at is null)
    ) into result;
  else
    raise sqlstate 'PT422' using message = 'Unknown resource';
  end if;
  return result;
end
$$;

commit;
