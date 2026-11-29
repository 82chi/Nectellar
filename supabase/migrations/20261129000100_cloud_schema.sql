begin;

create schema nectellar_private;
create schema nectellar_api;
revoke all on schema nectellar_private, nectellar_api from public, anon, authenticated;
grant usage on schema nectellar_private, nectellar_api to authenticated;

create table nectellar_private.profiles (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete restrict,
  display_name text not null check (display_name ~ '[^[:space:]]'),
  language text not null default 'ja' check (language in ('ja', 'en')),
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now() check (updated_at >= created_at)
);

create table nectellar_private.orbit_events (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  id text not null default gen_random_uuid()::text check (id ~ '[^[:space:]]'),
  title text not null check (title ~ '[^[:space:]]'),
  start_date date not null check (start_date between date '0001-01-01' and date '9999-12-31'),
  end_date date not null check (end_date between start_date and date '9999-12-31'),
  all_day boolean not null,
  start_time time(0),
  end_time time(0),
  color text not null check (color in ('blue', 'green', 'orange')),
  memo text not null default '',
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now() check (updated_at >= created_at),
  deleted_at timestamptz(3),
  primary key (owner_id, id),
  check (start_time is null or (start_time < time '24:00' and extract(second from start_time) = 0)),
  check (end_time is null or (end_time < time '24:00' and extract(second from end_time) = 0)),
  check ((all_day and start_time is null and end_time is null) or (not all_day and start_time is not null)),
  check (start_date <> end_date or end_time is null or end_time > start_time)
);
create index orbit_live_start on nectellar_private.orbit_events (owner_id, start_date, id) where deleted_at is null;

create table nectellar_private.shredder_tasks (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  id text not null default gen_random_uuid()::text check (id ~ '[^[:space:]]'),
  title text not null check (title ~ '[^[:space:]]'),
  status text not null default 'open' check (status in ('open', 'inProgress', 'completed')),
  starred boolean not null default false,
  due_date date check (due_date between date '0001-01-01' and date '9999-12-31'),
  due_time time(0) check (due_time is null or (due_date is not null and due_time < time '24:00' and extract(second from due_time) = 0)),
  current_completion_id text,
  completion_kind text generated always as ('completed'::text) stored,
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now() check (updated_at >= created_at),
  deleted_at timestamptz(3),
  primary key (owner_id, id),
  check ((status = 'completed') = (current_completion_id is not null))
);

create table nectellar_private.shredder_history (
  owner_id uuid not null default auth.uid(),
  id text not null default gen_random_uuid()::text check (id ~ '[^[:space:]]'),
  task_id text not null,
  kind text not null check (kind in ('completed', 'reopened')),
  occurred_at timestamptz(3) not null default now(),
  from_status text,
  to_status text,
  title_snapshot text,
  starred_snapshot boolean,
  completion_id text,
  completion_kind text generated always as ('completed'::text) stored,
  undo_until timestamptz(3),
  voided_at timestamptz(3),
  primary key (owner_id, id),
  unique (owner_id, task_id, id, kind),
  foreign key (owner_id, task_id) references nectellar_private.shredder_tasks(owner_id, id) on delete restrict,
  foreign key (owner_id, task_id, completion_id, completion_kind)
    references nectellar_private.shredder_history(owner_id, task_id, id, kind),
  check (
    (kind = 'completed' and from_status is not null and from_status in ('open', 'inProgress')
      and title_snapshot is not null and title_snapshot ~ '[^[:space:]]'
      and starred_snapshot is not null and to_status is null and completion_id is null)
    or
    (kind = 'reopened' and to_status is not null and to_status in ('open', 'inProgress')
      and completion_id is not null and from_status is null and title_snapshot is null and starred_snapshot is null
      and undo_until is null and voided_at is null)
  ),
  check (undo_until is null or undo_until = occurred_at + interval '3 seconds'),
  check (voided_at is null or (undo_until is not null and voided_at >= occurred_at and voided_at < undo_until))
);
alter table nectellar_private.shredder_tasks
  add constraint current_task_completion foreign key (owner_id, id, current_completion_id, completion_kind)
  references nectellar_private.shredder_history(owner_id, task_id, id, kind) deferrable initially deferred;
create unique index one_reopen_per_completion on nectellar_private.shredder_history (owner_id, completion_id) where kind = 'reopened';
create index history_by_date on nectellar_private.shredder_history (owner_id, occurred_at desc, id);

create table nectellar_private.mutation_receipts (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  request_id uuid not null,
  operation text not null,
  payload_hash bytea not null check (octet_length(payload_hash) = 32),
  result jsonb not null default '{}'::jsonb check (jsonb_typeof(result) = 'object'),
  created_at timestamptz(3) not null default now(),
  primary key (owner_id, request_id)
);

-- These tables are intentionally outside the Data API's exposed schemas.
revoke all on all tables in schema nectellar_private from public, anon, authenticated;
do $$
declare
  relation text;
  owner_check constant text := '(owner_id = (select auth.uid()) and (select auth.jwt()->>''is_anonymous'') is distinct from ''true'')';
begin
  foreach relation in array array['profiles', 'orbit_events', 'shredder_tasks', 'shredder_history', 'mutation_receipts'] loop
    execute format('alter table nectellar_private.%I enable row level security', relation);
    execute format('alter table nectellar_private.%I force row level security', relation);
    execute format('create policy own_read on nectellar_private.%I for select to authenticated using (%s)', relation, owner_check);
    execute format('create policy own_insert on nectellar_private.%I for insert to authenticated with check (%s)', relation, owner_check);
    execute format('create policy own_update on nectellar_private.%I for update to authenticated using (%s) with check (%s)',
      relation, owner_check, owner_check);
  end loop;
end
$$;

grant select on nectellar_private.orbit_events, nectellar_private.shredder_tasks,
  nectellar_private.shredder_history, nectellar_private.mutation_receipts to authenticated;
grant insert (title, start_date, end_date, all_day, start_time, end_time, color, memo)
  on nectellar_private.orbit_events to authenticated;
grant update (title, start_date, end_date, all_day, start_time, end_time, color, memo, updated_at, deleted_at, revision)
  on nectellar_private.orbit_events to authenticated;
grant insert (title, due_date, due_time) on nectellar_private.shredder_tasks to authenticated;
grant update (title, status, starred, due_date, due_time, current_completion_id, updated_at, deleted_at, revision)
  on nectellar_private.shredder_tasks to authenticated;
grant insert (task_id, kind, occurred_at, from_status, to_status, title_snapshot, starred_snapshot, completion_id, undo_until)
  on nectellar_private.shredder_history to authenticated;
grant update (voided_at) on nectellar_private.shredder_history to authenticated;
grant insert (request_id, operation, payload_hash), update (result) on nectellar_private.mutation_receipts to authenticated;
-- Profiles remain reserved until the profile phase. No client grants are needed now.

commit;
