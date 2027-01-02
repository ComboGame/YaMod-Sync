-- Fresh, dedicated Supabase Free project. No Auth accounts or Edge Functions.
create schema ymx;
revoke all on schema ymx from public, anon, authenticated;
create table ymx.rooms (
  id text primary key,
  code text unique not null default upper(left(replace(gen_random_uuid()::text,'-',''),8)),
  host text not null check (host ~ '^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.trycloudflare\.com$'),
  title text not null check (length(btrim(title)) between 1 and 48),
  people smallint not null,
  capacity smallint not null check (capacity between 2 and 20 and people between 1 and capacity),
  locked boolean not null,
  presenter text check (length(presenter)<=32),
  track text check (length(track)<=100),
  expires timestamptz not null
);
create index on ymx.rooms(expires);
create table ymx.buckets (
  key text primary key,
  minute timestamptz not null,
  hits integer not null
);
alter table ymx.rooms enable row level security;
alter table ymx.buckets enable row level security;
revoke all on all tables in schema ymx from public, anon, authenticated;

-- One fixed window per operation group and source, plus a shared ceiling.
create function ymx.take(k text, maximum int) returns boolean language plpgsql
set search_path = '' as $$
declare n int;
begin
  insert into ymx.buckets as b values(k, date_trunc('minute',now()),1)
  on conflict(key) do update set minute=excluded.minute,
    hits=case when b.minute=excluded.minute then b.hits+1 else 1 end
  returning hits into n;
  return n<=maximum;
end $$;
revoke all on function ymx.take from public, anon, authenticated;

create function public.ymx(op text, data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '3s' as $$
declare
  source text := coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'cf-connecting-ip',
    split_part(nullif(current_setting('request.headers',true),'')::jsonb->>'x-forwarded-for',',',1),'local');
  bucket text;
  rid text;
  result jsonb;
  token text := data->>'owner';
  c text;
begin
  if op is null or op not in ('list','code','saved','publish','renew','remove')
    or data is null or jsonb_typeof(data)<>'object' or octet_length(data::text)>2048
    then return '{"error":"invalid"}'; end if;
  bucket := case when op='code' then 'code' when op in ('list','saved') then 'read' else 'write' end;
  if not ymx.take('all',600) or not ymx.take(bucket||md5(source),
      case bucket when 'code' then 6 when 'write' then 18 else 24 end)
    then return '{"error":"slow"}'; end if;
  delete from ymx.rooms where expires<=now();
  delete from ymx.buckets where minute<now()-interval '2 minutes';
  if bucket='write' then
    if token is null or token !~ '^[a-f0-9]{64}$' then return '{"error":"invalid"}'; end if;
    -- The public identity is bound to this session's random owner capability.
    rid := left(encode(sha256(convert_to(token,'UTF8')),'hex'),32);
    if op='remove' then
      delete from ymx.rooms where id=rid;
      return '{}';
    end if;
    if op='renew' then
      update ymx.rooms set people=(data->>'people')::smallint, track=data->>'track',
        expires=now()+interval '90 seconds' where id=rid returning code into c;
      if not found then return '{"error":"missing"}'; end if;
    else
      if not ymx.take('publish'||md5(source),5) or (select count(*) from ymx.rooms)>=200
        then return '{"error":"slow"}'; end if;
      insert into ymx.rooms(id,host,title,people,capacity,locked,presenter,track,expires)
        values(rid,data->>'host',data->>'title',(data->>'people')::smallint,
          (data->>'capacity')::smallint,(data->>'locked')::boolean,data->>'presenter',
          data->>'track',now()+interval '90 seconds')
        on conflict(id) do update set host=excluded.host, people=excluded.people,
          track=excluded.track, expires=excluded.expires
        returning code into c;
    end if;
    return jsonb_build_object('code',c);
  end if;
  select jsonb_agg(to_jsonb(r)-'code'-'expires') into result from (
    select * from ymx.rooms where expires>now() and
      case op when 'code' then code=data->>'code'
        when 'saved' then (data->'ids') ? id
        else id>coalesce(data->>'after','') end
    order by id limit 20
  ) r;
  return jsonb_build_object('rooms',coalesce(result,'[]'));
end $$;
revoke all on function public.ymx from public, anon, authenticated;
grant execute on function public.ymx to anon;
