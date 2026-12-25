-- Product entries use the existing manager-only drafts and published snapshots.
-- No accounts, completed purchases or demonstration rows are created.
alter table public.academy_content_drafts drop constraint if exists academy_content_drafts_kind_check;
alter table public.academy_content_drafts add constraint academy_content_drafts_kind_check
  check (kind in ('news','gallery','video','coach','contact','product'));
