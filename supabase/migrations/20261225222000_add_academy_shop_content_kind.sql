-- Product entries use the existing manager-only drafts and published snapshots.
-- No accounts, completed purchases or demonstration rows are created.
alter table public.academy_content_drafts drop constraint if exists academy_content_drafts_kind_check;
alter table public.academy_content_drafts add constraint academy_content_drafts_kind_check
  check (kind in ('news','gallery','video','coach','contact','product'));

-- A sample stays private even if a publish request bypasses the frontend.
alter table public.academy_content_public add constraint academy_content_public_no_demo_products
  check (kind <> 'product' or (payload->>'demo_sample') is distinct from 'true');
