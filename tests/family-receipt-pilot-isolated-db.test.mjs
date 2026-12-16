import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('pilot admission defaults off, isolates families and keeps the review queue open during pause', async () => {
 const db = new PGlite();
 const a = '11111111-1111-4111-8111-111111111111';
 const b = '22222222-2222-4222-8222-222222222222';
 try {
  await db.exec(`
   create schema auth; create schema internal; create schema storage;
   create role anon; create role authenticated; create role service_role;
   create function auth.uid() returns uuid language sql stable
     as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
   create table public.parents(id text primary key,user_id uuid,status text);
   create table public.family_payment_receipts(parent_user_id uuid,status text);
   create table storage.objects(bucket_id text,name text);
   alter table storage.objects enable row level security;
   grant usage on schema auth, storage, internal to authenticated;
   grant insert on storage.objects to authenticated;
   create policy mock_existing_owner on storage.objects for insert to authenticated
     with check (split_part(name,'/',1) = (select auth.uid())::text);
   insert into public.parents values ('a','${a}','active'),('b','${b}','active');
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261216103800_gate_family_receipt_single_family_pilot.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261216111000_allow_family_receipts_for_eligible_families.sql',import.meta.url),'utf8'));
  const identify = uid => db.query("select set_config('test.user_id',$1,false)",[uid]);
  const allowed = async () => (await db.query('select public.family_receipt_pilot_eligible() as ok')).rows[0].ok;
  const upload = (uid, ns='family', bucket='payment-proofs') => db.query('insert into storage.objects values ($1,$2)',[bucket,`${uid}/${ns}/proof.pdf`]);
  const receipt = (uid) => db.query("insert into family_payment_receipts values ($1,'pending')",[uid]);
  const denied = (fn) => assert.rejects(fn,{code:'42501'});

  await identify(a);
  await db.exec('set role anon');
  await denied(allowed);
  await db.exec('reset role; set role authenticated');
  assert.equal(await allowed(),false);
  await denied(() => upload(a));
  await upload(a,'individual');
  await upload(a,'family','player-documents');
  await denied(() => db.query('select * from internal.family_receipt_pilot'));
  await db.exec("reset role; update internal.family_receipt_pilot set enabled=true,parent_id='a'; set role authenticated;");
  assert.equal(await allowed(),true);
  await upload(a);
  await denied(() => upload(b));
  await identify(b);
  assert.equal(await allowed(),false);
  await denied(() => upload(b));
  await db.exec('reset role');
  await denied(() => receipt(b));
  await identify(a);
  await receipt(a);
  await db.exec('update internal.family_receipt_pilot set enabled=false; set role authenticated');
  assert.equal(await allowed(),false);
  await denied(() => upload(a));
  await db.exec('reset role');
  await denied(() => receipt(a));
  await db.exec("update public.family_payment_receipts set status='needs_info'; set role authenticated;");
  await upload(a);
  await identify(b);
  await denied(() => upload(b));
  await db.exec("reset role; update public.family_payment_receipts set status='approved';");
  assert.deepEqual((await db.query('select status from public.family_payment_receipts')).rows,[{status:'approved'}]);
  await db.exec("update public.parents set status='inactive' where id='a'; update internal.family_receipt_pilot set enabled=true;");
  await identify(a);
  assert.equal(await allowed(),false);
  await denied(() => receipt(a));
  await db.exec("update internal.family_receipt_pilot set parent_id=null,allow_all_active_families=true;");
  assert.equal(await allowed(),false,'Inactive family stays ineligible when mode is general');
  await denied(() => receipt(a));
  await identify(b);
  assert.equal(await allowed(),true,'Another active family is eligible without a selection');
  await db.exec('set role authenticated');
  await upload(b);
  await db.exec('reset role');
  await receipt(b);
  await db.exec("update public.parents set status='active' where id='a'");
  await identify(a);
  assert.equal(await allowed(),true);
  await receipt(a);
  await assert.rejects(() => db.exec("update internal.family_receipt_pilot set parent_id='a'"),{code:'23514'});
  await db.exec('update internal.family_receipt_pilot set enabled=false');
  assert.equal(await allowed(),false,'Pause still applies when all active families are selected');
  await denied(() => receipt(a));
 } finally {
  await db.close();
 }
});
