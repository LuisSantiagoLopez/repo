-- Scoreboard: one row per user, whole state as JSON.
-- Paste this in Supabase -> SQL Editor -> Run.

create table if not exists public.scoreboard_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  config jsonb,
  plan jsonb,
  updated_at timestamptz not null default now()
);

alter table public.scoreboard_state enable row level security;

drop policy if exists "own row select" on public.scoreboard_state;
drop policy if exists "own row insert" on public.scoreboard_state;
drop policy if exists "own row update" on public.scoreboard_state;
drop policy if exists "own row delete" on public.scoreboard_state;

create policy "own row select" on public.scoreboard_state
  for select using (auth.uid() = user_id);
create policy "own row insert" on public.scoreboard_state
  for insert with check (auth.uid() = user_id);
create policy "own row update" on public.scoreboard_state
  for update using (auth.uid() = user_id);
create policy "own row delete" on public.scoreboard_state
  for delete using (auth.uid() = user_id);
