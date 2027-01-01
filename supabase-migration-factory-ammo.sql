-- ============================================================================
-- LRS Tracker — factory ammo on rifles.
-- Factory (store-bought) ammo is saved as a row in the loads table with
-- kind = 'factory', so range sessions, groups, the Range tab and the solver
-- use it just like a handload.
-- Run ONCE in Supabase Dashboard → SQL Editor → New query → Run.
-- Required before saving factory ammo. Safe to re-run.
-- ============================================================================

alter table public.loads add column if not exists kind    text;  -- 'factory', or null for a handload
alter table public.loads add column if not exists maker   text;  -- e.g. "Hornady"
alter table public.loads add column if not exists product text;  -- e.g. "Precision Hunter"
