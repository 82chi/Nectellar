begin;

create or replace function nectellar_private.valid_shreds(items jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  item jsonb;
begin
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 200 then return false; end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) <> 'object' or not (item ?& array['id','title','completed'])
      or item - array['id','title','completed','startTime','endTime','inProgress'] <> '{}'::jsonb
      or jsonb_typeof(item->'id') <> 'string' or length(btrim(item->>'id')) not between 1 and 200
      or jsonb_typeof(item->'title') <> 'string' or length(btrim(item->>'title')) not between 1 and 500
      or jsonb_typeof(item->'completed') <> 'boolean' then return false; end if;
    if item ? 'inProgress' and (jsonb_typeof(item->'inProgress') <> 'boolean'
      or (item->'inProgress' = 'true'::jsonb and item->'completed' = 'true'::jsonb)) then return false; end if;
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
commit;
