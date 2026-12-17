-- Recapsom accounts. Each person sees and changes only their own rows (row level security).
-- Keys are stored locked by the app before they leave the device; this database never sees them open.

create table if not exists public.studios (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  wrapped_key jsonb not null check (pg_column_size(wrapped_key) < 2048),
  vault jsonb check (vault is null or pg_column_size(vault) < 16384),
  import_key text check (import_key is null or import_key ~ '^[A-Za-z0-9+/]{43}=$'),
  import_box text check (import_box is null or char_length(import_box) < 16384),
  import_requested_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.jobs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9:._-]{1,120}$'),
  title text not null check (char_length(title) between 1 and 200),
  recaps smallint not null check (recaps between 1 and 6),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists jobs_by_user_time on public.jobs (user_id, created_at desc);

alter table public.studios enable row level security;
alter table public.jobs enable row level security;

revoke all on public.studios, public.jobs from anon;
grant select, insert, update, delete on public.studios, public.jobs to authenticated;

drop policy if exists "own studio" on public.studios;
create policy "own studio" on public.studios
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "own jobs" on public.jobs;
create policy "own jobs" on public.jobs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- A person can keep at most 500 jobs, so nobody can fill the database.
create or replace function public.limit_jobs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.jobs where user_id = new.user_id) >= 500 then
    raise exception 'job limit reached' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists limit_jobs on public.jobs;
create trigger limit_jobs before insert on public.jobs for each row execute function public.limit_jobs();

-- Lets the daily check touch the database so the free project never pauses. Returns nothing private.
create or replace function public.ping() returns integer language sql stable set search_path = '' as 'select 1';
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;

-- Telegram bot: the half-finished setup of a recap started from the owner's chat. Only the bot
-- (server side) touches this table; no app user can read it.
create table if not exists public.bot_drafts (
  chat_id text primary key check (chat_id ~ '^-?[0-9]{1,20}$'),
  draft jsonb not null check (pg_column_size(draft) < 8192),
  updated_at timestamptz not null default now()
);
alter table public.bot_drafts enable row level security;
revoke all on public.bot_drafts from anon, authenticated;

-- Which Telegram chat belongs to which studio, so jobs started in Telegram show in the app.
alter table public.studios add column if not exists telegram_chat_id text
  check (telegram_chat_id is null or telegram_chat_id ~ '^-?[0-9]{1,20}$');

-- Jobs the bot started, so "is it done?" can be answered in the chat.
create table if not exists public.bot_jobs (
  chat_id text not null check (chat_id ~ '^-?[0-9]{1,20}$'),
  job_id text not null check (job_id ~ '^[A-Za-z0-9_-]{6,64}$'),
  title text not null check (char_length(title) <= 200),
  created_at timestamptz not null default now(),
  primary key (chat_id, job_id)
);
alter table public.bot_jobs enable row level security;
revoke all on public.bot_jobs from anon, authenticated;

-- The last few lines of the owner's chat with the bot, so it can follow a conversation.
create table if not exists public.bot_history (
  chat_id text primary key check (chat_id ~ '^-?[0-9]{1,20}$'),
  messages jsonb not null default '[]'::jsonb check (pg_column_size(messages) < 32768),
  updated_at timestamptz not null default now()
);
alter table public.bot_history enable row level security;
revoke all on public.bot_history from anon, authenticated;

-- Live job status, written by the recap jobs with the secret key and read by the app and the bot,
-- so following a job costs no storage reads. Each person reads only the status of their own jobs.
create table if not exists public.job_status (
  job_id text primary key check (job_id ~ '^[A-Za-z0-9:._-]{1,120}$'),
  status jsonb not null check (pg_column_size(status) < 65536),
  updated_at timestamptz not null default now()
);
alter table public.job_status enable row level security;
revoke all on public.job_status from anon, authenticated;
grant select on public.job_status to authenticated;
drop policy if exists "own job status" on public.job_status;
create policy "own job status" on public.job_status
  for select to authenticated
  using (exists (select 1 from public.jobs j where j.id = job_status.job_id and j.user_id = (select auth.uid())));
