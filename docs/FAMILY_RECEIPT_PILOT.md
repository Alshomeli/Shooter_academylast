# Family receipt: one-family pilot

The migration ships **off**. It does not select a parent, enable the Vite build
flag, publish the site, or send notifications. The single private row in
`internal.family_receipt_pilot` carries an active `public.parents.id`, not a
name, email, or client-supplied account ID. Only a database administrator may
configure it. The public eligibility check returns only a boolean for the
signed-in caller.

## Before any production change

Confirm approvals for applying this specific migration, choosing the pilot
family, changing the build flag, and publishing. Verify auth, private storage,
individual receipts, and the full pilot workflow on disposable Supabase first.
Confirm the production schema and migration ledger separately, including the
existing storage fix logged under a different version. Do not use an
unreviewed bulk migration push.

With a separately approved release, first apply the migration with the pilot
still off. Verify the eligible and ineligible parent journeys, then explicitly
select **one** approved active parent record and enable admissions. The family
receipt interface still requires its separate build flag. Test data and fixture
configuration must never target a hosted Supabase instance.

## Pause

An administrator turns **enabled** off on the singleton row. New submissions
(including attempts using previously uploaded files) are rejected by the
database. A correction can upload evidence only if the owner has an existing
receipt awaiting/eligible for correction; the existing correction RPC still
validates receipt ownership, status, and the uploaded evidence. Managers can
continue reviewing the existing queue. Keep the interface build flag on while
that queue is being processed. Do not delete receipts or storage objects as
part of a pause; retain existing evidence. Check that new intake is denied and
that the manager can still process a pending receipt.

## General availability

Once the separate general-availability migration is deployed and a release is
explicitly approved, an administrator sets **enabled** and
**allow_all_active_families** on the singleton row and leaves **parent_id**
empty. The eligibility RPC still requires an active parent, and new batches
still require at least two eligible unpaid siblings for the same period.
The existing pause procedure applies to either mode. Neither migration
turns on admissions or changes the frontend build flag.
