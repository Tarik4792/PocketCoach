-- Coach Mode v1 (DRAFT - not applied yet)
-- Trainers build programs, share an invite code, clients join and follow them.
-- Run in the Supabase SQL editor only after reviewing. Safe to run once; does not touch existing data
-- except adding one nullable column to `workouts`.

-- Helper: true when the caller signed in for real (not an anonymous session).
create or replace function public.is_real_user()
returns boolean
language sql stable
as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false;
$$;

-- 1. Coach profiles ----------------------------------------------------------
create table if not exists public.coach_profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  bio          text check (char_length(bio) <= 500),
  photo_url    text,
  specialty    text check (char_length(specialty) <= 80),
  city         text check (char_length(city) <= 80),
  created_at   timestamptz not null default now()
);

alter table public.coach_profiles enable row level security;

create policy "coach profiles are public"
  on public.coach_profiles for select using (true);

create policy "coaches manage own profile"
  on public.coach_profiles for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_real_user());

-- 2. Programs ----------------------------------------------------------------
create table if not exists public.programs (
  id            uuid primary key default gen_random_uuid(),
  coach_id      uuid not null references public.coach_profiles (user_id) on delete cascade,
  title         text not null check (char_length(title) between 1 and 80),
  description   text check (char_length(description) <= 1000),
  level         text check (level in ('Beginner', 'Intermediate', 'Advanced')),
  weeks         int  not null check (weeks between 1 and 12),
  days_per_week int  not null check (days_per_week between 1 and 7),
  status        text not null default 'draft' check (status in ('draft', 'published')),
  invite_code   text unique,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists programs_coach_idx on public.programs (coach_id);

-- 3. Program days (one row per training day) -------------------------------------
create table if not exists public.program_days (
  id         uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs (id) on delete cascade,
  week       int  not null check (week between 1 and 12),
  day        int  not null check (day between 1 and 7),
  title      text not null,
  -- [{ name, exercisedb_id, sets, reps, rest_sec, notes }]
  exercises  jsonb not null default '[]'::jsonb,
  unique (program_id, week, day)
);

-- 4. Enrollments (client follows a program) -----------------------------------
create table if not exists public.enrollments (
  id         uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs (id) on delete cascade,
  coach_id   uuid not null references public.coach_profiles (user_id) on delete cascade,
  client_id  uuid not null references auth.users (id) on delete cascade,
  status     text not null default 'active' check (status in ('active', 'left')),
  joined_at  timestamptz not null default now(),
  unique (program_id, client_id)
);

create index if not exists enrollments_coach_idx on public.enrollments (coach_id);
create index if not exists enrollments_client_idx on public.enrollments (client_id);

-- 5. Link logged workouts to a program day -----------------------------------
alter table public.workouts
  add column if not exists program_day_id uuid references public.program_days (id) on delete set null;

-- RLS: programs and days ------------------------------------------------------
alter table public.programs     enable row level security;
alter table public.program_days enable row level security;
alter table public.enrollments  enable row level security;

create policy "coach manages own programs"
  on public.programs for all
  using (coach_id = auth.uid())
  with check (coach_id = auth.uid());

create policy "enrolled clients read published programs"
  on public.programs for select
  using (
    status = 'published'
    and exists (
      select 1 from public.enrollments e
      where e.program_id = programs.id and e.client_id = auth.uid() and e.status = 'active'
    )
  );

create policy "coach manages own program days"
  on public.program_days for all
  using (exists (select 1 from public.programs p where p.id = program_id and p.coach_id = auth.uid()))
  with check (exists (select 1 from public.programs p where p.id = program_id and p.coach_id = auth.uid()));

create policy "enrolled clients read program days"
  on public.program_days for select
  using (exists (
    select 1 from public.enrollments e
    join public.programs p on p.id = e.program_id
    where e.program_id = program_days.program_id
      and e.client_id = auth.uid() and e.status = 'active' and p.status = 'published'
  ));

-- RLS: enrollments (inserts only happen through join_program below)
create policy "clients read own enrollments"
  on public.enrollments for select using (client_id = auth.uid());

create policy "coaches read their clients"
  on public.enrollments for select using (coach_id = auth.uid());

create policy "clients can leave"
  on public.enrollments for update
  using (client_id = auth.uid())
  with check (client_id = auth.uid() and status in ('active', 'left'));

-- Coaches can see workouts their clients logged against the coach's programs.
create policy "coaches read client program workouts"
  on public.workouts for select
  using (
    program_day_id is not null
    and exists (
      select 1 from public.program_days d
      join public.programs p on p.id = d.program_id
      where d.id = workouts.program_day_id and p.coach_id = auth.uid()
    )
  );

-- Join by invite code ----------------------------------------------------------
-- Clients never list programs; they call this with a code and get the program id back.
create or replace function public.join_program(code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  prog public.programs%rowtype;
begin
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;

  select * into prog
  from public.programs
  where invite_code = upper(trim(code)) and status = 'published';

  if not found then
    raise exception 'invalid code';
  end if;

  if prog.coach_id = auth.uid() then
    raise exception 'coaches cannot join their own program';
  end if;

  insert into public.enrollments (program_id, coach_id, client_id)
  values (prog.id, prog.coach_id, auth.uid())
  on conflict (program_id, client_id) do update set status = 'active';

  return prog.id;
end;
$$;

revoke all on function public.join_program(text) from public;
grant execute on function public.join_program(text) to authenticated;

-- Invite codes: 6 characters, no look-alike letters (0/O, 1/I).
create or replace function public.new_invite_code()
returns text
language plpgsql
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text;
begin
  loop
    result := '';
    for i in 1..6 loop
      result := result || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.programs where invite_code = result);
  end loop;
  return result;
end;
$$;

-- Give every program a code when it is created.
create or replace function public.programs_set_code()
returns trigger
language plpgsql
as $$
begin
  if new.invite_code is null then
    new.invite_code := public.new_invite_code();
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists programs_set_code on public.programs;
create trigger programs_set_code
  before insert or update on public.programs
  for each row execute function public.programs_set_code();
