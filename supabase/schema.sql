-- Ejecutar en SQL Editor del proyecto de Supabase.
create extension if not exists pgcrypto;

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tag text not null,
  captain text not null,
  discord text not null,
  logo text,
  players jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);
create table if not exists public.matches (
  id text primary key,
  round integer not null,
  slot integer not null,
  team_a uuid references public.teams(id),
  team_b uuid references public.teams(id),
  winner uuid references public.teams(id),
  score_a integer,
  score_b integer
);
create table if not exists public.settings (
  key text primary key,
  value text not null
);
insert into public.settings(key,value) values ('registrationOpen','true'),('bracketPublished','false') on conflict (key) do nothing;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('team-logos','team-logos',true,5242880,array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('identity-documents','identity-documents',false,5242880,array['image/png','image/jpeg','application/pdf'])
on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

alter table public.teams enable row level security;
alter table public.matches enable row level security;
alter table public.settings enable row level security;
revoke all on public.teams,public.matches,public.settings from anon,authenticated;
grant all on public.teams,public.matches,public.settings to service_role;

create or replace function public.generate_bracket() returns void
language plpgsql security definer set search_path = public as $$
declare ids uuid[]; n integer; size integer := 1; rounds integer := 0; r integer; s integer; a uuid; b uuid; w uuid;
begin
  select array_agg(id order by random()) into ids from teams where status='approved';
  n := coalesce(array_length(ids,1),0);
  if n < 2 then raise exception 'Se necesitan al menos dos equipos aprobados'; end if;
  while size < n loop size := size*2; rounds := rounds+1; end loop;
  delete from matches;
  for r in 0..rounds-1 loop
    for s in 0..(size/(2^(r+1))::integer)-1 loop
      insert into matches(id,round,slot) values (r||'-'||s,r,s);
    end loop;
  end loop;
  for s in 0..size/2-1 loop
    a := ids[s+1]; b := ids[size-s];
    update matches set team_a=a,team_b=b,winner=case when b is null then a else null end where id='0-'||s;
  end loop;
  if rounds > 1 then
    for r in 0..rounds-2 loop
      for s in 0..(size/(2^(r+1))::integer)-1 loop
        select winner into w from matches where id=r||'-'||s;
        if w is not null then
          if s%2=0 then update matches set team_a=w where id=(r+1)||'-'||(s/2); 
          else update matches set team_b=w where id=(r+1)||'-'||(s/2); end if;
        end if;
      end loop;
    end loop;
  end if;
  update settings set value='true' where key='bracketPublished';
  update settings set value='false' where key='registrationOpen';
end $$;

create or replace function public.record_result(match_id text, winning_team uuid, points_a integer, points_b integer) returns void
language plpgsql security definer set search_path = public as $$
declare m matches%rowtype; next_id text;
begin
  select * into m from matches where id=match_id for update;
  if not found or m.team_a is null or m.team_b is null or winning_team not in (m.team_a,m.team_b) then raise exception 'Partido o ganador inválido'; end if;
  if points_a < 0 or points_b < 0 or points_a=points_b or (winning_team=m.team_a)<>(points_a>points_b) then raise exception 'Marcador inválido'; end if;
  next_id := (m.round+1)||'-'||(m.slot/2);
  if exists(select 1 from matches where id=next_id and winner is not null) then raise exception 'La siguiente ronda ya tiene un resultado'; end if;
  update matches set winner=winning_team,score_a=points_a,score_b=points_b where id=match_id;
  if m.slot%2=0 then update matches set team_a=winning_team where id=next_id;
  else update matches set team_b=winning_team where id=next_id; end if;
end $$;

revoke execute on function public.generate_bracket() from public,anon,authenticated;
revoke execute on function public.record_result(text,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.generate_bracket() to service_role;
grant execute on function public.record_result(text,uuid,integer,integer) to service_role;
