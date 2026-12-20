begin;

-- The hosted wrapper continues to expose only sync_read and sync_write.
alter function nectellar_api.sync_write(text,uuid,jsonb) rename to sync_write_v1;

create function nectellar_api.sync_write(p_operation text,p_request_id uuid,p_payload jsonb)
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
        (id,title,start_date,end_date,all_day,start_time,end_time,color,memo,created_at,updated_at)
      values(target_id,rec->>'title',nectellar_private.date_key(rec->>'startDate'),nectellar_private.date_key(rec->>'endDate'),
        (rec->>'allDay')::boolean,nectellar_private.time_key(rec->>'startTime'),nectellar_private.time_key(rec->>'endTime'),
        rec->>'color',rec->>'memo',(rec->>'createdAt')::timestamptz,stamp)
      on conflict(owner_id,id) do update set title=excluded.title,start_date=excluded.start_date,end_date=excluded.end_date,
        all_day=excluded.all_day,start_time=excluded.start_time,end_time=excluded.end_time,color=excluded.color,memo=excluded.memo,
        updated_at=excluded.updated_at,revision=e.revision+1 where e.deleted_at is null;
      if not found then raise sqlstate 'PT409'; end if;
    else
      if jsonb_typeof(p_payload#>'{value,history}') is distinct from 'array' then raise sqlstate 'PT422'; end if;
      insert into nectellar_private.shredder_tasks as t
        (id,title,memo,status,starred,due_date,due_time,current_completion_id,created_at,updated_at,deleted_at)
      values(target_id,rec->>'title',coalesce(rec->>'memo',''),rec->>'status',(rec->>'starred')::boolean,
        nectellar_private.date_key(rec#>>'{due,date}'),nectellar_private.time_key(rec#>>'{due,time}'),
        rec->>'currentCompletionId',(rec->>'createdAt')::timestamptz,stamp,(rec->>'deletedAt')::timestamptz)
      on conflict(owner_id,id) do update set title=excluded.title,memo=excluded.memo,status=excluded.status,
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
revoke all on function nectellar_api.sync_write(text,uuid,jsonb) from public,anon;
grant execute on function nectellar_api.sync_write(text,uuid,jsonb) to authenticated;
commit;
