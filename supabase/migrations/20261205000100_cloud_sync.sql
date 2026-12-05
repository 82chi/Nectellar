begin;

-- Grant a row to an explicitly enrolled development Auth UUID out of band.
create table nectellar_private.sync_members (
  owner_id uuid primary key references auth.users(id) on delete restrict
);
create table nectellar_private.sync_heads (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete restrict,
  cursor bigint not null check (cursor > 0)
);
create table nectellar_private.sync_changes (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  resource text not null check (resource in ('orbit','shredder','rush','language','theme','weather')),
  cursor bigint not null check (cursor > 0),
  primary key (owner_id, resource)
);
create table nectellar_private.rush_entries (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  id text not null check (btrim(id) <> ''),
  name text not null check (btrim(name) <> ''),
  url text not null check (url ~ '^https?://[^/@[:space:]]+([/?#]|$)'),
  kind text not null check (kind in ('webApp','link','desktopTool')),
  icon_url text check (icon_url ~ '^https?://[^/@[:space:]]+([/?#]|$)'),
  description text,
  position integer check (position >= 0),
  created_at timestamptz(3),
  updated_at timestamptz(3),
  deleted_at timestamptz(3),
  primary key (owner_id,id),
  unique (owner_id,position) deferrable initially deferred,
  check ((position is null) = (deleted_at is not null)),
  check (updated_at >= created_at)
);
create table nectellar_private.user_preferences (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete restrict,
  key text not null,
  value jsonb not null,
  updated_at timestamptz(3) not null default now(),
  primary key (owner_id,key),
  check ((
    case key
      when 'language' then value in ('"ja"'::jsonb,'"en"'::jsonb)
      when 'theme' then value in ('"light"'::jsonb,'"dark"'::jsonb)
      when 'weather' then
        jsonb_typeof(value) = 'object' and value ?& array['mode','location']
        and value - array['mode','location'] = '{}'::jsonb
        and value->>'mode' in ('manual','auto')
        and case when value->'location' = 'null'::jsonb then true
          when jsonb_typeof(value->'location') = 'object'
            and jsonb_typeof(value#>'{location,name}') = 'string'
            and jsonb_typeof(value#>'{location,latitude}') = 'number'
            and jsonb_typeof(value#>'{location,longitude}') = 'number'
          then (value->'location') - array['name','latitude','longitude'] = '{}'::jsonb
            and length(btrim(value#>>'{location,name}')) > 0 and length(value#>>'{location,name}') <= 60
            and (value#>>'{location,latitude}')::numeric between -90 and 90
            and (value#>>'{location,longitude}')::numeric between -180 and 180
          else false end
      else false
    end
  ) is true)
);

do $$
declare relation text;
  own text := '(owner_id = (select auth.uid()) and (select auth.jwt()->>''is_anonymous'') is distinct from ''true'')';
begin
  foreach relation in array array['sync_members','sync_heads','sync_changes','rush_entries','user_preferences'] loop
    execute format('revoke all on nectellar_private.%I from public, anon, authenticated',relation);
    execute format('alter table nectellar_private.%I enable row level security',relation);
    execute format('alter table nectellar_private.%I force row level security',relation);
    execute format('create policy own_read on nectellar_private.%I for select to authenticated using (%s)',relation,own);
    execute format('grant select on nectellar_private.%I to authenticated',relation);
    if relation <> 'sync_members' then
      execute format('create policy own_insert on nectellar_private.%I for insert to authenticated with check (%s)',relation,own);
      execute format('create policy own_update on nectellar_private.%I for update to authenticated using (%s) with check (%s)',relation,own,own);
    end if;
  end loop;
end
$$;
grant insert (cursor), update (cursor) on nectellar_private.sync_heads to authenticated;
grant insert (resource,cursor), update (cursor) on nectellar_private.sync_changes to authenticated;
grant insert (id,name,url,kind,icon_url,description,position,created_at,updated_at),
  update (name,url,kind,icon_url,description,position,updated_at,deleted_at)
  on nectellar_private.rush_entries to authenticated;
grant insert (key,value), update (value,updated_at) on nectellar_private.user_preferences to authenticated;

create function nectellar_private.sync_member() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare caller uuid := nectellar_private.require_user();
begin
  if not exists (select 1 from nectellar_private.sync_members where owner_id = caller) then
    raise sqlstate 'PT403' using message = 'Sync membership required';
  end if;
  return caller;
end
$$;

create function nectellar_private.track_sync_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare caller uuid := auth.uid();
  target text := tg_argv[0];
  next_cursor bigint;
begin
  -- Administrative maintenance has no caller JWT. Application writes use RLS.
  if caller is null then return new; end if;
  if target = 'preference' then target := new.key; end if;
  insert into nectellar_private.sync_heads as head (cursor) values (1)
    on conflict (owner_id) do update set cursor = head.cursor + 1
    returning cursor into next_cursor;
  insert into nectellar_private.sync_changes (resource,cursor) values (target,next_cursor)
    on conflict (owner_id,resource) do update set cursor = excluded.cursor;
  return new;
end
$$;
create trigger orbit_sync after insert or update on nectellar_private.orbit_events
  for each row execute function nectellar_private.track_sync_change('orbit');
create trigger tasks_sync after insert or update on nectellar_private.shredder_tasks
  for each row execute function nectellar_private.track_sync_change('shredder');
create trigger history_sync after insert or update on nectellar_private.shredder_history
  for each row execute function nectellar_private.track_sync_change('shredder');
create trigger rush_sync after insert or update on nectellar_private.rush_entries
  for each row execute function nectellar_private.track_sync_change('rush');
create trigger preferences_sync after insert or update on nectellar_private.user_preferences
  for each row execute function nectellar_private.track_sync_change('preference');

create function nectellar_api.sync_read(p_after bigint default null) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare caller uuid := nectellar_private.sync_member();
  head bigint := coalesce((select cursor from nectellar_private.sync_heads where owner_id = caller),0);
  revisions jsonb;
  data jsonb := '{}'::jsonb;
  target text;
  targets text[] := array['orbit','shredder','rush','language','theme','weather'];
begin
  if p_after is not null and (p_after < 0 or p_after > head) then
    raise sqlstate 'PT409' using message = 'Snapshot required';
  end if;
  select jsonb_object_agg(k,coalesce(c.cursor,0)::text) into revisions from unnest(targets) as keys(k)
    left join nectellar_private.sync_changes c on c.owner_id = caller and c.resource = k;
  foreach target in array targets loop
    if p_after is not null and (revisions->>target)::bigint <= p_after then continue; end if;
    if target in ('orbit','shredder') then
      data := data || jsonb_build_object(target,nectellar_api.cloud_read(target));
    elsif target = 'rush' then
      data := data || jsonb_build_object('rush',(
        select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id',id,'name',name,'url',url,'kind',kind,'iconUrl',icon_url,'description',description,
          'position',position,'createdAt',nectellar_private.utc_iso(created_at),'updatedAt',nectellar_private.utc_iso(updated_at)
        )) order by position),'[]'::jsonb) from nectellar_private.rush_entries
        where owner_id = caller and deleted_at is null
      ));
    else
      data := data || jsonb_build_object(target,(select value from nectellar_private.user_preferences
        where owner_id = caller and key = target));
    end if;
  end loop;
  return jsonb_build_object('owner',caller,'cursor',head::text,'revisions',revisions,'data',data);
end
$$;

create function nectellar_api.sync_write(p_operation text, p_request_id uuid, p_payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare caller uuid := nectellar_private.sync_member();
  target text;
  digest bytea;
  receipt nectellar_private.mutation_receipts%rowtype;
  expected bigint;
  actual bigint;
  entries jsonb;
  mutation_result jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(caller::text,0));
  if p_operation like 'orbit.%' or p_operation like 'task.%' then
    return nectellar_api.cloud_mutate(p_operation,p_request_id,p_payload);
  end if;
  target := split_part(p_operation,'.',2);
  if p_request_id is null or jsonb_typeof(p_payload) is distinct from 'object'
    or not (p_payload ?& array['revision','value']) or p_payload - array['revision','value'] <> '{}'::jsonb
    or coalesce(p_payload->>'revision','') !~ '^(0|[1-9][0-9]{0,18})$'
    or p_operation not in ('rush.replace','preference.language','preference.theme','preference.weather') then
    raise sqlstate 'PT422' using message = 'Invalid sync mutation';
  end if;
  if p_operation = 'rush.replace' then target := 'rush'; end if;
  expected := (p_payload->>'revision')::bigint;
  digest := sha256(convert_to(p_payload::text,'UTF8'));
  insert into nectellar_private.mutation_receipts (request_id,operation,payload_hash)
    values (p_request_id,p_operation,digest) on conflict (owner_id,request_id) do nothing;
  if not found then
    select * into receipt from nectellar_private.mutation_receipts where owner_id = caller and request_id = p_request_id;
    if receipt.operation is distinct from p_operation or receipt.payload_hash is distinct from digest then
      raise sqlstate 'PT409' using message = 'Request ID already used with different input';
    end if;
    return receipt.result;
  end if;

  actual := coalesce((select cursor from nectellar_private.sync_changes where owner_id = caller and resource = target),0);
  if actual <> expected then raise sqlstate 'PT409' using message = 'Sync revision conflict'; end if;

  if target = 'rush' then
    entries := p_payload->'value';
    if jsonb_typeof(entries) <> 'array' then raise sqlstate 'PT422' using message = 'Invalid Rush order'; end if;
    if exists (select 1 from jsonb_array_elements(entries) as e(item)
      where jsonb_typeof(item) is distinct from 'object' or not (item ?& array['id','name','url','kind'])
        or item - array['id','name','url','kind','iconUrl','description','position','createdAt','updatedAt'] <> '{}'::jsonb
        or jsonb_typeof(item->'id') is distinct from 'string'
        or jsonb_typeof(item->'name') is distinct from 'string'
        or jsonb_typeof(item->'url') is distinct from 'string'
        or jsonb_typeof(item->'kind') is distinct from 'string')
      or exists (select 1 from jsonb_array_elements(entries) as e(item) group by item->>'id' having count(*) > 1)
      or exists (select 1 from jsonb_array_elements(entries) as e(item)
        join nectellar_private.rush_entries r on r.owner_id = caller and r.id = item->>'id' and r.deleted_at is not null) then
      raise sqlstate 'PT422' using message = 'Invalid or retired Rush ID';
    end if;
    update nectellar_private.rush_entries as r set position = null, deleted_at = now()
      where r.owner_id = caller and r.deleted_at is null
        and not exists (select 1 from jsonb_array_elements(entries) as e(item) where item->>'id' = r.id);
    insert into nectellar_private.rush_entries (id,name,url,kind,icon_url,description,position,created_at,updated_at)
      select item->>'id',item->>'name',item->>'url',item->>'kind',item->>'iconUrl',item->>'description',
        ordinality - 1,(item->>'createdAt')::timestamptz,(item->>'updatedAt')::timestamptz
        from jsonb_array_elements(entries) with ordinality as e(item,ordinality)
      on conflict (owner_id,id) do update set
        name = excluded.name, url = excluded.url, kind = excluded.kind, icon_url = excluded.icon_url,
        description = excluded.description, position = excluded.position, updated_at = excluded.updated_at;
  else
    insert into nectellar_private.user_preferences (key,value) values (target,p_payload->'value')
      on conflict (owner_id,key) do update set value = excluded.value, updated_at = now();
  end if;

  mutation_result := jsonb_build_object('revision',coalesce((select cursor from nectellar_private.sync_changes
    where owner_id = caller and resource = target),0)::text);
  update nectellar_private.mutation_receipts set result = mutation_result
    where owner_id = caller and request_id = p_request_id;
  return mutation_result;
end
$$;

revoke all on function nectellar_private.sync_member(), nectellar_private.track_sync_change(),
  nectellar_api.sync_read(bigint), nectellar_api.sync_write(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function nectellar_private.sync_member(), nectellar_api.sync_read(bigint),
  nectellar_api.sync_write(text,uuid,jsonb) to authenticated;
commit;
