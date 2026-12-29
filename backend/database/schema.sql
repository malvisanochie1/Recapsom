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
-- so following a job costs no storage reads. Each status names whose recap it is, and only that person
-- sees it: a recap's number is not a secret, so knowing one opens nothing.
create table if not exists public.job_status (
  job_id text primary key check (job_id ~ '^[A-Za-z0-9:._-]{1,120}$'),
  status jsonb not null check (pg_column_size(status) < 65536),
  updated_at timestamptz not null default now()
);
alter table public.job_status add column if not exists user_id uuid references auth.users (id) on delete cascade;
create index if not exists job_status_by_user on public.job_status (user_id);
alter table public.job_status enable row level security;
revoke all on public.job_status from anon, authenticated;
grant select on public.job_status to authenticated;
drop policy if exists "own job status" on public.job_status;
create policy "own job status" on public.job_status
  for select to authenticated
  using (exists (select 1 from public.jobs j where j.id = job_status.job_id and j.user_id = (select auth.uid())));

-- Problem reports from friends' studios, so the owner sees why a run stopped without asking anyone
-- for screenshots. A studio proves who it belongs to with a random token the app stores in that
-- studio's GitHub secrets; only the token's SHA-256 is kept here.
create table if not exists public.report_tokens (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists report_tokens_by_user on public.report_tokens (user_id, created_at desc);
alter table public.report_tokens enable row level security;
revoke all on public.report_tokens from anon, authenticated;
grant insert on public.report_tokens to authenticated;
drop policy if exists "add own report token" on public.report_tokens;
create policy "add own report token" on public.report_tokens
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- Each person keeps their ten newest tokens, so a run that started before a new token still reports.
create or replace function public.trim_report_tokens() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.report_tokens
  where user_id = new.user_id
    and hash not in (
      select hash from public.report_tokens where user_id = new.user_id order by created_at desc limit 10
    );
  return null;
end $$;
drop trigger if exists trim_report_tokens on public.report_tokens;
create trigger trim_report_tokens after insert on public.report_tokens
  for each row execute function public.trim_report_tokens();

-- The reports themselves. Only the report service (server side) reads or writes them.
create table if not exists public.studio_errors (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  source text not null check (char_length(source) <= 80),
  job_id text check (job_id is null or char_length(job_id) <= 120),
  reason text check (reason is null or char_length(reason) <= 500),
  log text check (log is null or char_length(log) <= 8000),
  run_id text check (run_id is null or run_id ~ '^[0-9]{1,20}$'),
  created_at timestamptz not null default now()
);
create index if not exists studio_errors_by_time on public.studio_errors (created_at desc);
create index if not exists studio_errors_by_user_time on public.studio_errors (user_id, created_at desc);
alter table public.studio_errors enable row level security;
revoke all on public.studio_errors from anon, authenticated;

-- Accounts that may open the owner page. An account is added only after it types a code the
-- report service sent to the owner's own Telegram chat.
create table if not exists public.app_owners (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_owners enable row level security;
revoke all on public.app_owners from anon, authenticated;

-- Only the owner's studio writes job statuses here, so each one belongs to the owner: to the owner
-- account that lists the recap, or the first one. What other people list as their recaps never counts.
create or replace function public.own_job_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null then
    select o.user_id into new.user_id
    from public.app_owners o left join public.jobs j on j.user_id = o.user_id and j.id = new.job_id
    order by (j.id is not null) desc, o.created_at
    limit 1;
  end if;
  return new;
end $$;
drop trigger if exists own_job_status on public.job_status;
create trigger own_job_status before insert or update on public.job_status
  for each row execute function public.own_job_status();
-- Statuses saved before they named anyone get their owner from the same rule.
update public.job_status set user_id = null where user_id is null;

create table if not exists public.owner_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  tries smallint not null default 0,
  expires_at timestamptz not null
);
alter table public.owner_codes enable row level security;
revoke all on public.owner_codes from anon, authenticated;

-- Every user's own Telegram bot, linked by their app so it can chat like the owner's. The keys the bot
-- needs to act in their studio are sealed (AES-GCM, server-only key); Telegram proves each update with
-- the secret it was given for that bot, of which only the SHA-256 is kept.
create table if not exists public.bot_studios (
  user_id uuid primary key references auth.users (id) on delete cascade,
  chat_id text not null check (chat_id ~ '^-?[0-9]{1,20}$'),
  secret_hash text not null unique check (secret_hash ~ '^[0-9a-f]{64}$'),
  sealed text not null check (char_length(sealed) < 8000),
  updated_at timestamptz not null default now()
);
alter table public.bot_studios enable row level security;
revoke all on public.bot_studios from anon, authenticated;
