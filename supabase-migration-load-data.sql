-- ============================================================================
-- LRS Tracker — published load data (start/max charges, velocities, COAL)
-- copied from the powder and bullet makers' current sources.
-- Run ONCE in Supabase Dashboard → SQL Editor → New query → Run. Safe to re-run.
-- ============================================================================

create table if not exists public.load_data (
  id         text primary key,
  cartridge  text not null default '',
  bullet     text not null default '',
  bullet_wt  text not null default '',
  powder     text not null default '',
  start_gr   text not null default '',
  start_fps  text not null default '',
  max_gr     text not null default '',
  max_fps    text not null default '',
  compressed boolean not null default false,
  coal       text not null default '',
  trim_to    text not null default '',
  barrel_in  text not null default '',
  primer     text not null default '',
  brass      text not null default '',
  source     text not null default '',
  page       text not null default '',
  checked_on text not null default '',
  notes      text not null default '',
  user_id    uuid default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Per-user security, same pattern as the other tables.
alter table public.load_data enable row level security;

drop policy if exists "own load data" on public.load_data;
create policy "own load data" on public.load_data for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
