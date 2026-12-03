begin;

alter table nectellar_private.shredder_tasks add column memo text not null default '';
grant insert (memo), update (memo) on nectellar_private.shredder_tasks to authenticated;

create or replace function nectellar_private.task_write(p_operation text, p_payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  caller uuid := nectellar_private.require_user();
  source nectellar_private.shredder_tasks%rowtype;
  completion nectellar_private.shredder_history%rowtype;
  item jsonb := p_payload->'task';
  next_title text;
  next_memo text;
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
      or item - array['title','memo','status','starred','due'] <> '{}'::jsonb
      or (item ? 'title' and jsonb_typeof(item->'title') <> 'string')
      or (item ? 'memo' and jsonb_typeof(item->'memo') <> 'string')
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
  next_memo := coalesce(item->>'memo', source.memo, '');
  next_status := coalesce(item->>'status', source.status);
  next_star := coalesce((item->>'starred')::boolean, source.starred);
  next_due_date := case when item ? 'due' then nectellar_private.date_key(item->'due'->>'date') else source.due_date end;
  next_due_time := case when item ? 'due' then nectellar_private.time_key(item->'due'->>'time') else source.due_time end;
  next_completion := source.current_completion_id;

  if p_operation = 'task.create' then
    insert into nectellar_private.shredder_tasks (title, memo, due_date, due_time)
    values (next_title, next_memo, next_due_date, next_due_time) returning id, revision into result_id, result_revision;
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
  set title = next_title, memo = next_memo, status = next_status, starred = next_star,
    due_date = next_due_date, due_time = next_due_time, current_completion_id = next_completion,
    updated_at = greatest(at_time, source.updated_at + interval '1 millisecond'), revision = source.revision + 1
  where owner_id = caller and id = source.id returning id, revision into result_id, result_revision;
  return jsonb_build_object('id', result_id, 'revision', result_revision::text);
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
      'color', e.color, 'memo', e.memo, 'revision', e.revision::text,
      'createdAt', nectellar_private.utc_iso(e.created_at), 'updatedAt', nectellar_private.utc_iso(e.updated_at)
    ) order by e.start_date, e.id), '[]'::jsonb)) into result
    from nectellar_private.orbit_events e where e.owner_id = caller and e.deleted_at is null;
  elsif p_resource = 'shredder' then
    select jsonb_build_object(
      'tasks', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'memo', t.memo, 'status', t.status, 'starred', t.starred,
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
