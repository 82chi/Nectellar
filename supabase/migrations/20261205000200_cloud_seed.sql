begin;

alter table nectellar_private.sync_members add column can_seed boolean not null default false;
grant insert (id,created_at,updated_at) on nectellar_private.orbit_events to authenticated;
grant insert (id,status,starred,current_completion_id,created_at,updated_at,deleted_at)
  on nectellar_private.shredder_tasks to authenticated;
grant insert (id) on nectellar_private.shredder_history to authenticated;

-- Initial seeding is separate from sync and unavailable to ordinary members.
-- No Nitro handler exposes this RPC. Its fixture caller must first verify the backup.
create function nectellar_api.sync_seed(p_export_id uuid, p_records jsonb, p_preferences jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare caller uuid := nectellar_private.sync_member();
  operation_name constant text := 'sync.seed';
  digest bytea;
  receipt nectellar_private.mutation_receipts%rowtype;
  mutation_result jsonb;
begin
  if not exists (select 1 from nectellar_private.sync_members where owner_id = caller and can_seed) then
    raise sqlstate 'PT403' using message = 'Seed permission required';
  end if;
  if p_export_id is null or jsonb_typeof(p_records) is distinct from 'object'
    or jsonb_typeof(p_records->'orbitEvents') is distinct from 'array'
    or jsonb_typeof(p_records->'shredderTasks') is distinct from 'array'
    or jsonb_typeof(p_records->'shredderHistory') is distinct from 'array'
    or jsonb_typeof(p_records->'rushEntries') is distinct from 'array'
    or p_records - array['orbitEvents','shredderTasks','shredderHistory','rushEntries'] <> '{}'::jsonb
    or jsonb_typeof(p_preferences) is distinct from 'object'
    or p_preferences - array['language','theme','weather'] <> '{}'::jsonb then
    raise sqlstate 'PT422' using message = 'Invalid seed payload';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(caller::text,0));
  digest := sha256(convert_to(jsonb_build_array(p_records,p_preferences)::text,'UTF8'));
  insert into nectellar_private.mutation_receipts (request_id,operation,payload_hash)
    values (p_export_id,operation_name,digest) on conflict (owner_id,request_id) do nothing;
  if not found then
    select * into receipt from nectellar_private.mutation_receipts where owner_id = caller and request_id = p_export_id;
    if receipt.operation is distinct from operation_name or receipt.payload_hash is distinct from digest then
      raise sqlstate 'PT409' using message = 'Export ID already used with different input';
    end if;
    return receipt.result;
  end if;

  if exists (select 1 from nectellar_private.orbit_events where owner_id = caller)
    or exists (select 1 from nectellar_private.shredder_tasks where owner_id = caller)
    or exists (select 1 from nectellar_private.rush_entries where owner_id = caller)
    or exists (select 1 from nectellar_private.user_preferences where owner_id = caller) then
    raise sqlstate 'PT409' using message = 'Cloud account already contains data';
  end if;

  insert into nectellar_private.orbit_events
    (id,title,start_date,end_date,all_day,start_time,end_time,color,memo,created_at,updated_at)
    select item->>'id',item->>'title',nectellar_private.date_key(item->>'startDate'),
      nectellar_private.date_key(item->>'endDate'),(item->>'allDay')::boolean,
      nectellar_private.time_key(item->>'startTime'),nectellar_private.time_key(item->>'endTime'),
      item->>'color',item->>'memo',(item->>'createdAt')::timestamptz,(item->>'updatedAt')::timestamptz
    from jsonb_array_elements(p_records->'orbitEvents') as source(item);

  insert into nectellar_private.shredder_tasks
    (id,title,memo,status,starred,due_date,due_time,current_completion_id,created_at,updated_at,deleted_at)
    select item->>'id',item->>'title',coalesce(item->>'memo',''),item->>'status',(item->>'starred')::boolean,
      nectellar_private.date_key(item#>>'{due,date}'),nectellar_private.time_key(item#>>'{due,time}'),
      item->>'currentCompletionId',(item->>'createdAt')::timestamptz,
      (item->>'updatedAt')::timestamptz,(item->>'deletedAt')::timestamptz
    from jsonb_array_elements(p_records->'shredderTasks') as source(item);

  insert into nectellar_private.shredder_history
    (id,task_id,kind,occurred_at,from_status,to_status,title_snapshot,starred_snapshot,completion_id)
    select item->>'id',item->>'taskId',item->>'kind',(item->>'occurredAt')::timestamptz,
      item->>'from',item->>'to',item->>'title',(item->>'starred')::boolean,item->>'completionId'
    from jsonb_array_elements(p_records->'shredderHistory') as source(item);

  insert into nectellar_private.rush_entries
    (id,name,url,kind,icon_url,description,position,created_at,updated_at)
    select item->>'id',item->>'name',item->>'url',item->>'kind',item->>'iconUrl',item->>'description',
      (item->>'position')::integer,(item->>'createdAt')::timestamptz,(item->>'updatedAt')::timestamptz
    from jsonb_array_elements(p_records->'rushEntries') as source(item);

  insert into nectellar_private.user_preferences (key,value)
    select key,value from jsonb_each(p_preferences);

  mutation_result := jsonb_build_object('counts',(
    select jsonb_object_agg(key,jsonb_array_length(value)) from jsonb_each(p_records)
  ));
  update nectellar_private.mutation_receipts set result = mutation_result
    where owner_id = caller and request_id = p_export_id;
  return mutation_result;
end
$$;

revoke all on function nectellar_api.sync_seed(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function nectellar_api.sync_seed(uuid,jsonb,jsonb) to authenticated;
commit;
