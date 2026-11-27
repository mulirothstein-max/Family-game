-- Family Game database schema. Run ONCE in Supabase SQL Editor on a clean project.
-- If you already ran an earlier schema, STOP and inspect existing tables before running this.
create extension if not exists pgcrypto;

create table if not exists public.players (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null unique check (char_length(nickname) between 1 and 24),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  submission_type text not null check (submission_type in ('text','photo','audio')),
  starts_at timestamptz not null,
  submission_closes_at timestamptz not null,
  voting_closes_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (starts_at < submission_closes_at and submission_closes_at < voting_closes_at)
);

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  text_content text,
  media_url text,
  created_at timestamptz not null default now(),
  unique(challenge_id, player_id),
  check (text_content is not null or media_url is not null)
);

create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  submission_id uuid not null references public.submissions(id) on delete cascade,
  voter_id uuid not null references public.players(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(challenge_id, voter_id, submission_id)
);

alter table public.players enable row level security;
alter table public.challenges enable row level security;
alter table public.submissions enable row level security;
alter table public.votes enable row level security;

drop policy if exists "read players" on public.players;
create policy "read players" on public.players for select to authenticated using (true);
drop policy if exists "read challenges" on public.challenges;
create policy "read challenges" on public.challenges for select to authenticated using (true);
drop policy if exists "read submissions" on public.submissions;
create policy "read submissions" on public.submissions for select to authenticated using (true);
drop policy if exists "read votes own" on public.votes;
create policy "read votes own" on public.votes for select to authenticated using (voter_id = auth.uid());

create or replace function public.join_family(p_nickname text)
returns public.players
language plpgsql security definer set search_path=public
as $$
declare result public.players;
begin
  if auth.uid() is null then raise exception 'יש להתחבר תחילה'; end if;
  if length(trim(p_nickname)) not between 1 and 24 then raise exception 'הכינוי חייב להכיל 1 עד 24 תווים'; end if;
  insert into public.players(id,nickname) values(auth.uid(),trim(p_nickname))
  on conflict(id) do update set nickname=excluded.nickname
  returning * into result;
  return result;
exception when unique_violation then
  raise exception 'הכינוי כבר תפוס, בחרו כינוי אחר';
end $$;

create or replace function public.submit_entry(p_challenge_id uuid,p_text text,p_media_url text)
returns void language plpgsql security definer set search_path=public
as $$
declare c public.challenges;
begin
  if auth.uid() is null then raise exception 'לא מחוברים'; end if;
  if not exists(select 1 from public.players where id=auth.uid()) then raise exception 'יש לבחור כינוי תחילה'; end if;
  select * into c from public.challenges where id=p_challenge_id;
  if not found then raise exception 'האתגר לא נמצא'; end if;
  if now() < c.starts_at or now() >= c.submission_closes_at then raise exception 'זמן ההגשות הסתיים או טרם התחיל'; end if;
  if c.submission_type='text' and coalesce(trim(p_text),'')='' then raise exception 'יש לכתוב תשובה'; end if;
  if c.submission_type in ('photo','audio') and p_media_url is null then raise exception 'יש לצרף קובץ'; end if;
  insert into public.submissions(challenge_id,player_id,text_content,media_url)
  values(p_challenge_id,auth.uid(),nullif(trim(p_text),''),p_media_url);
end $$;

create or replace function public.cast_votes(p_challenge_id uuid,p_submission_ids uuid[])
returns void language plpgsql security definer set search_path=public
as $$
declare c public.challenges;
begin
  if auth.uid() is null then raise exception 'לא מחוברים'; end if;
  select * into c from public.challenges where id=p_challenge_id;
  if not found or now() < c.submission_closes_at or now() >= c.voting_closes_at then raise exception 'זמן ההצבעה אינו פתוח'; end if;
  if array_length(p_submission_ids,1) <> 2 or (select count(distinct x) from unnest(p_submission_ids) x) <> 2 then raise exception 'יש לבחור שתי הגשות שונות'; end if;
  if exists(select 1 from public.submissions where id=any(p_submission_ids) and challenge_id=p_challenge_id and player_id=auth.uid()) then raise exception 'אי אפשר להצביע לעצמכם'; end if;
  if (select count(*) from public.submissions where id=any(p_submission_ids) and challenge_id=p_challenge_id) <> 2 then raise exception 'בחירת הגשות לא תקינה'; end if;
  if exists(select 1 from public.votes where challenge_id=p_challenge_id and voter_id=auth.uid()) then raise exception 'כבר הצבעתם באתגר הזה'; end if;
  insert into public.votes(challenge_id,submission_id,voter_id)
  select p_challenge_id,x,auth.uid() from unnest(p_submission_ids) x;
end $$;

create or replace function public.admin_add_challenge(p_title text,p_description text,p_type text,p_starts_at timestamptz,p_submission_closes_at timestamptz,p_voting_closes_at timestamptz)
returns uuid language plpgsql security definer set search_path=public
as $$
declare new_id uuid;
begin
  if not exists(select 1 from public.players where id=auth.uid() and is_admin) then raise exception 'אין הרשאת מנהל'; end if;
  if p_type not in ('text','photo','audio') then raise exception 'סוג הגשה לא תקין'; end if;
  insert into public.challenges(title,description,submission_type,starts_at,submission_closes_at,voting_closes_at)
  values(p_title,p_description,p_type,p_starts_at,p_submission_closes_at,p_voting_closes_at) returning id into new_id;
  return new_id;
end $$;

create or replace function public.admin_delete_challenge(p_challenge_id uuid)
returns void language plpgsql security definer set search_path=public
as $$
begin
  if not exists(select 1 from public.players where id=auth.uid() and is_admin) then raise exception 'אין הרשאת מנהל'; end if;
  delete from public.challenges where id=p_challenge_id;
end $$;

create or replace view public.total_scores as
select p.id as player_id,p.nickname,
  coalesce((select count(*) from public.submissions s join public.challenges c on c.id=s.challenge_id
            where s.player_id=p.id and c.voting_closes_at <= now()),0)
  + coalesce((select count(*) from public.votes v join public.submissions s on s.id=v.submission_id
              join public.challenges c on c.id=v.challenge_id
              where s.player_id=p.id and c.voting_closes_at <= now()),0) as points
from public.players p;

create or replace view public.weekly_scores as
select p.id as player_id,p.nickname,
  coalesce((select count(*) from public.submissions s
            where s.player_id=p.id and s.created_at >= now()-interval '7 days'),0)
  + coalesce((select count(*) from public.votes v join public.submissions s on s.id=v.submission_id
              where s.player_id=p.id and v.created_at >= now()-interval '7 days'),0) as points
from public.players p;

-- Score views are only queried after challenge voting has closed by the app.
grant select on public.total_scores to authenticated;
grant select on public.weekly_scores to authenticated;
grant execute on function public.join_family(text) to authenticated;
grant execute on function public.submit_entry(uuid,text,text) to authenticated;
grant execute on function public.cast_votes(uuid,uuid[]) to authenticated;
grant execute on function public.admin_add_challenge(text,text,text,timestamptz,timestamptz,timestamptz) to authenticated;
grant execute on function public.admin_delete_challenge(uuid) to authenticated;

-- Storage bucket for challenge photos/audio. Files are public-read; uploads require a signed-in user.
insert into storage.buckets(id,name,public) values('family-media','family-media',true)
on conflict(id) do nothing;
drop policy if exists "family media upload" on storage.objects;
create policy "family media upload" on storage.objects for insert to authenticated
with check (bucket_id='family-media' and (storage.foldername(name))[1]=auth.uid()::text);
drop policy if exists "family media read" on storage.objects;
create policy "family media read" on storage.objects for select to authenticated using (bucket_id='family-media');
