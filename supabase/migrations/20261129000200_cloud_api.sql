begin;

create function nectellar_private.require_user() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare caller uuid := auth.uid();
begin
  if caller is null then raise sqlstate 'PT401' using message = 'Authentication required'; end if;
  if (auth.jwt()->>'is_anonymous') = 'true' then
    raise sqlstate 'PT403' using message = 'Anonymous users are not supported';
  end if;
  return caller;
end
$$;

create function nectellar_private.date_key(value text) returns date
language plpgsql immutable strict security invoker set search_path = '' as $$
begin
  if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise sqlstate 'PT422' using message = 'Expected an ISO date';
  end if;
  return value::date;
end
$$;

create function nectellar_private.time_key(value text) returns time
language plpgsql immutable strict security invoker set search_path = '' as $$
begin
  if value !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise sqlstate 'PT422' using message = 'Expected HH:mm';
  end if;
  return value::time;
end
$$;

create function nectellar_private.utc_iso(value timestamptz) returns text
language sql stable strict security invoker set search_path = '' as $$
  select to_char(value at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

create function nectellar_private.edit_key(p_payload jsonb) returns bigint
language plpgsql immutable security invoker set search_path = '' as $$
begin
  if jsonb_typeof(p_payload->'id') is distinct from 'string' or not (p_payload->>'id' ~ '[^[:space:]]')
    or jsonb_typeof(p_payload->'revision') is distinct from 'string'
    or not (p_payload->>'revision' ~ '^[1-9][0-9]{0,18}$')
  then raise sqlstate 'PT422' using message = 'ID and revision required';
  end if;
  return (p_payload->>'revision')::bigint;
end
$$;

create function nectellar_private.orbit_write(p_operation text, p_payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  caller uuid := nectellar_private.require_user();
  source nectellar_private.orbit_events%rowtype;
  expected bigint;
  item jsonb := p_payload->'event';
  destination date;
  copies jsonb;
  result_id text;
  result_revision bigint;
  start_day date;
  end_day date;
  begins time;
  ends time;
begin
  if p_operation not in ('orbit.create', 'orbit.update', 'orbit.delete', 'orbit.duplicate') then
    raise sqlstate 'PT422' using message = 'Unknown operation';
  end if;
  if p_operation <> 'orbit.create' then
    expected := nectellar_private.edit_key(p_payload);
    select * into source from nectellar_private.orbit_events
      where owner_id = caller and id = p_payload->>'id' and deleted_at is null for update;
    if not found then raise sqlstate 'PT404' using message = 'Event not found'; end if;
    if source.revision <> expected then raise sqlstate 'PT409' using message = 'Stale event revision'; end if;
  end if;

  if p_operation = 'orbit.duplicate' then
    if jsonb_typeof(p_payload->'dates') is distinct from 'array'
      then raise sqlstate 'PT422' using message = 'Destination dates required'; end if;
    if jsonb_array_length(p_payload->'dates') = 0 or exists (
      select 1 from jsonb_array_elements(p_payload->'dates') as day(value) where jsonb_typeof(day.value) <> 'string'
    ) then raise sqlstate 'PT422' using message = 'Destination dates required'; end if;

    for destination in
      select distinct nectellar_private.date_key(day.value)
      from jsonb_array_elements_text(p_payload->'dates') as day(value)
    loop
      if destination = source.start_date then
        raise sqlstate 'PT422' using message = 'Duplicating to the original date is not supported';
      end if;
    end loop;

    with destinations as (
      select distinct nectellar_private.date_key(day.value) as start_date
      from jsonb_array_elements_text(p_payload->'dates') as day(value)
    ), inserted as (
      insert into nectellar_private.orbit_events (title, start_date, end_date, all_day, start_time, end_time, color, memo)
      select source.title, d.start_date, d.start_date + (source.end_date - source.start_date),
        source.all_day, source.start_time, source.end_time, source.color, source.memo
      from destinations d
      returning id, start_date, revision
    )
    select jsonb_agg(jsonb_build_object('id', id, 'revision', revision::text) order by start_date) into copies from inserted;
    return jsonb_build_object('copies', copies);
  end if;

  if p_operation = 'orbit.delete' then
    update nectellar_private.orbit_events
    set deleted_at = clock_timestamp(), updated_at = greatest(clock_timestamp(), source.updated_at + interval '1 millisecond'),
      revision = source.revision + 1
    where owner_id = caller and id = source.id returning id, revision into result_id, result_revision;
  else
    if jsonb_typeof(item) is distinct from 'object'
      or not (item ?& array['title','startDate','endDate','allDay','startTime','endTime','color','memo'])
      or item - array['title','startDate','endDate','allDay','startTime','endTime','color','memo'] <> '{}'::jsonb
      or jsonb_typeof(item->'title') <> 'string'
      or jsonb_typeof(item->'startDate') <> 'string' or jsonb_typeof(item->'endDate') <> 'string'
      or jsonb_typeof(item->'allDay') <> 'boolean'
      or jsonb_typeof(item->'startTime') not in ('string','null') or jsonb_typeof(item->'endTime') not in ('string','null')
      or jsonb_typeof(item->'color') <> 'string' or jsonb_typeof(item->'memo') <> 'string'
    then raise sqlstate 'PT422' using message = 'Invalid event input'; end if;
    start_day := nectellar_private.date_key(item->>'startDate');
    end_day := nectellar_private.date_key(item->>'endDate');
    begins := nectellar_private.time_key(item->>'startTime');
    ends := nectellar_private.time_key(item->>'endTime');

    if p_operation = 'orbit.create' then
      insert into nectellar_private.orbit_events (title, start_date, end_date, all_day, start_time, end_time, color, memo)
      values (btrim(item->>'title'), start_day, end_day, (item->>'allDay')::boolean, begins, ends, item->>'color', item->>'memo')
      returning id, revision into result_id, result_revision;
    else
      update nectellar_private.orbit_events
      set title = btrim(item->>'title'), start_date = start_day, end_date = end_day, all_day = (item->>'allDay')::boolean,
        start_time = begins, end_time = ends, color = item->>'color', memo = item->>'memo',
        updated_at = greatest(clock_timestamp(), source.updated_at + interval '1 millisecond'), revision = source.revision + 1
      where owner_id = caller and id = source.id returning id, revision into result_id, result_revision;
    end if;
  end if;
  return jsonb_build_object('id', result_id, 'revision', result_revision::text);
end
$$;

create function nectellar_private.task_write(p_operation text, p_payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  caller uuid := nectellar_private.require_user();
  source nectellar_private.shredder_tasks%rowtype;
  completion nectellar_private.shredder_history%rowtype;
  item jsonb := p_payload->'task';
  next_title text;
  next_status text;
  next_star boolean;
  next_due_date date;
  next_due_time time;
  next_completion text;
  at_time timestamptz(3);
  result_id text;
  result_revision bigint;
  expected bigint;
begin
  if p_operation not in ('task.create', 'task.update', 'task.undo', 'task.delete') then
    raise sqlstate 'PT422' using message = 'Unknown operation';
  end if;
  if p_operation <> 'task.create' then
    expected := nectellar_private.edit_key(p_payload);
    select * into source from nectellar_private.shredder_tasks
      where owner_id = caller and id = p_payload->>'id' and deleted_at is null for update;
    if not found then raise sqlstate 'PT404' using message = 'Task not found'; end if;
    if source.revision <> expected then raise sqlstate 'PT409' using message = 'Stale task revision'; end if;
  end if;

  at_time := clock_timestamp();
  if p_operation = 'task.delete' then
    update nectellar_private.shredder_tasks
    set deleted_at = at_time, updated_at = greatest(at_time, source.updated_at + interval '1 millisecond'),
      revision = source.revision + 1
    where owner_id = caller and id = source.id returning id, revision into result_id, result_revision;
    return jsonb_build_object('id', result_id, 'revision', result_revision::text);
  end if;

  if p_operation in ('task.update', 'task.create') then
    if jsonb_typeof(item) is distinct from 'object' or item = '{}'::jsonb
      or item - array['title','status','starred','due'] <> '{}'::jsonb
      or (item ? 'title' and jsonb_typeof(item->'title') <> 'string')
      or (item ? 'starred' and jsonb_typeof(item->'starred') <> 'boolean')
      or (item ? 'status' and (jsonb_typeof(item->'status') <> 'string' or item->>'status' not in ('open','inProgress','completed')))
      or (p_operation = 'task.create' and (not (item ? 'title') or item ?| array['status','starred']))
    then raise sqlstate 'PT422' using message = 'Invalid task input'; end if;
    if item ? 'due' and jsonb_typeof(item->'due') <> 'null' then
      if jsonb_typeof(item->'due') <> 'object'
        or not (item->'due' ?& array['date','time'])
        or (item->'due') - array['date','time'] <> '{}'::jsonb
        or jsonb_typeof(item->'due'->'date') <> 'string' or jsonb_typeof(item->'due'->'time') not in ('string','null')
      then raise sqlstate 'PT422' using message = 'Invalid task due date'; end if;
    end if;
  end if;

  next_title := coalesce(btrim(item->>'title'), source.title);
  next_status := coalesce(item->>'status', source.status);
  next_star := coalesce((item->>'starred')::boolean, source.starred);
  next_due_date := case when item ? 'due' then nectellar_private.date_key(item->'due'->>'date') else source.due_date end;
  next_due_time := case when item ? 'due' then nectellar_private.time_key(item->'due'->>'time') else source.due_time end;
  next_completion := source.current_completion_id;

  if p_operation = 'task.create' then
    insert into nectellar_private.shredder_tasks (title, due_date, due_time)
    values (next_title, next_due_date, next_due_time) returning id, revision into result_id, result_revision;
    return jsonb_build_object('id', result_id, 'revision', result_revision::text);
  end if;

  if source.status = 'completed' then
    select * into completion from nectellar_private.shredder_history
      where owner_id = caller and task_id = source.id and id = source.current_completion_id
        and kind = 'completed' and voided_at is null for update;
    if not found then raise sqlstate 'PT409' using message = 'Completion changed'; end if;
  end if;

  if p_operation = 'task.undo' then
    if source.status <> 'completed' or completion.undo_until is null or at_time >= completion.undo_until then
      raise sqlstate 'PT409' using message = 'Undo period expired';
    end if;
    update nectellar_private.shredder_history set voided_at = at_time
      where owner_id = caller and id = completion.id;
    next_status := completion.from_status;
    next_completion := null;
  elsif source.status <> 'completed' and next_status = 'completed' then
    insert into nectellar_private.shredder_history
      (task_id, kind, occurred_at, from_status, title_snapshot, starred_snapshot, undo_until)
    values (source.id, 'completed', at_time, source.status, next_title, next_star, at_time + interval '3 seconds')
    returning id into next_completion;
  elsif source.status = 'completed' and next_status <> 'completed' then
    insert into nectellar_private.shredder_history (task_id, kind, occurred_at, to_status, completion_id)
    values (source.id, 'reopened', at_time, next_status, completion.id);
    next_completion := null;
  end if;

  update nectellar_private.shredder_tasks
  set title = next_title, status = next_status, starred = next_star,
    due_date = next_due_date, due_time = next_due_time, current_completion_id = next_completion,
    updated_at = greatest(at_time, source.updated_at + interval '1 millisecond'), revision = source.revision + 1
  where owner_id = caller and id = source.id returning id, revision into result_id, result_revision;
  return jsonb_build_object('id', result_id, 'revision', result_revision::text);
end
$$;

create function nectellar_api.cloud_mutate(p_operation text, p_request_id uuid, p_payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  caller uuid := nectellar_private.require_user();
  digest bytea;
  receipt nectellar_private.mutation_receipts%rowtype;
  mutation_result jsonb;
  keys text[];
begin
  keys := case p_operation
    when 'orbit.create' then array['event']
    when 'orbit.update' then array['id','revision','event']
    when 'orbit.delete' then array['id','revision']
    when 'orbit.duplicate' then array['id','revision','dates']
    when 'task.create' then array['task']
    when 'task.update' then array['id','revision','task']
    when 'task.undo' then array['id','revision']
    when 'task.delete' then array['id','revision']
  end;
  if keys is null or p_request_id is null or jsonb_typeof(p_payload) is distinct from 'object'
    or not (p_payload ?& keys) or p_payload - keys <> '{}'::jsonb
  then raise sqlstate 'PT422' using message = 'Invalid mutation request'; end if;

  digest := sha256(convert_to(p_payload::text, 'UTF8'));
  insert into nectellar_private.mutation_receipts (request_id, operation, payload_hash)
    values (p_request_id, p_operation, digest) on conflict (owner_id, request_id) do nothing;
  if not found then
    select * into receipt from nectellar_private.mutation_receipts
      where owner_id = caller and request_id = p_request_id;
    if receipt.operation is distinct from p_operation or receipt.payload_hash is distinct from digest then
      raise sqlstate 'PT409' using message = 'Request ID already used with different input';
    end if;
    return receipt.result;
  end if;

  if p_operation like 'orbit.%' then
    mutation_result := nectellar_private.orbit_write(p_operation, p_payload);
  else
    mutation_result := nectellar_private.task_write(p_operation, p_payload);
  end if;
  update nectellar_private.mutation_receipts as r set result = mutation_result
    where r.owner_id = caller and r.request_id = p_request_id;
  return mutation_result;
end
$$;

create function nectellar_api.cloud_read(p_resource text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  caller uuid := nectellar_private.require_user();
  result jsonb;
begin
  if p_resource = 'orbit' then
    select jsonb_build_object('events', coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'startDate', to_char(e.start_date,'YYYY-MM-DD'), 'endDate', to_char(e.end_date,'YYYY-MM-DD'),
      'allDay', e.all_day, 'startTime', to_char(e.start_time,'HH24:MI'), 'endTime', to_char(e.end_time,'HH24:MI'),
      'color', e.color, 'memo', e.memo, 'revision', e.revision::text,
      'createdAt', nectellar_private.utc_iso(e.created_at), 'updatedAt', nectellar_private.utc_iso(e.updated_at)
    ) order by e.start_date, e.id), '[]'::jsonb)) into result
    from nectellar_private.orbit_events e where e.owner_id = caller and e.deleted_at is null;
  elsif p_resource = 'shredder' then
    select jsonb_build_object(
      'tasks', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'status', t.status, 'starred', t.starred,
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

revoke all on all functions in schema nectellar_private, nectellar_api from public, anon, authenticated;
grant execute on all functions in schema nectellar_private, nectellar_api to authenticated;

commit;
