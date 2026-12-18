import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
test('manager approval activates and assigns age groups for individual and sibling proofs atomically', async () => {
  const db = new PGlite();
  const uid = {
    manager:'00000000-0000-0000-0000-000000000001',
    accountant:'00000000-0000-0000-0000-000000000002',
    coachA:'00000000-0000-0000-0000-000000000003',
    coachB:'00000000-0000-0000-0000-000000000004',
  };
  try {
    await db.exec(`
      create schema auth; create schema internal;
      create role anon; create role authenticated; create role service_role;
      create function auth.uid() returns uuid language sql stable as \$\$
        select nullif(current_setting('test.uid',true),'')::uuid
      \$\$;
      create table public.staff(id text primary key,user_id uuid,role text,status text,coach_kind text default 'team',supervising_coach_id text);
      create function internal.is_academy_admin() returns boolean language sql stable as \$\$
        select exists(select 1 from public.staff where user_id=auth.uid() and role='manager' and status='active')
      \$\$;
      create table public.teams(id text primary key,name text,age_group text,status text,category_kind text,coach_id text,goalkeeper_coach_id text);
      create table public.players(id text primary key,birth_date date,status text,team_id text,archived_at date,position text);
      create table public.subscriptions(id text primary key,player_id text,status text);
      create table public.payment_proofs(id text primary key,player_id text,subscription_id text,status text,reviewed_by text);
      create table public.family_payment_receipts(id text primary key,status text,reviewed_by text);
      create table public.family_payment_receipt_items(receipt_id text,player_id text,subscription_id text);
      insert into public.staff values
      ('m','${uid.manager}','manager','active'),('a','${uid.accountant}','accountant','active'),
      ('ca','${uid.coachA}','coach','active'),('cb','${uid.coachB}','coach','active');
      insert into public.teams values
      ('A','2016 / 2017','','active','team','ca'),('B','2018 / 2019','','active','team','cb');
      insert into public.players values
        ('single','2016-01-01','inactive',null,null),('sibling-a','2017-01-01','inactive',null,null),
        ('sibling-b','2018-01-01','inactive',null,null),('generic','2016-01-02','inactive',null,null),
        ('archived','2016-01-03','inactive',null,current_date),('unmatched','2013-01-01','inactive',null,null),
        ('renewal','2016-01-01','active','A',null);
      insert into public.subscriptions select id,id,'unpaid' from public.players;
      insert into public.subscriptions values ('previous-renewal','renewal','paid');
      insert into public.payment_proofs select id,id,id,'pending',null from public.players;
      insert into public.family_payment_receipts values ('family','pending',null);
      insert into public.family_payment_receipt_items values ('family','sibling-a','sibling-a'),('family','sibling-b','sibling-b');
      grant usage on schema auth,internal to authenticated;
      grant select on public.players,public.teams,public.staff to authenticated;
      alter table public.players enable row level security;
      create function internal.current_staff_id() returns text language sql stable security definer set search_path='' as \$\$
        select id from public.staff where user_id=auth.uid() and status='active'
      \$\$;
      create function internal.is_goalkeeper(p text) returns boolean language sql immutable as \$\$
        select coalesce(p='goalkeeper',false)
      \$\$;
    `);
    const historic = await migration('20261029102118_automate_payment_activation_and_refund_receipts.sql');
    const resolver = historic.match(/create function internal\.birth_year_team\(p_birth_date date\)[\s\S]+?end \$\$;/i)?.[0];
    assert.ok(resolver, 'use the existing age-category resolver');
    await db.exec(resolver);
    const coach = await migration('20261216010000_scope_coach_player_documents.sql');
    const coachAccess = coach.match(/create or replace function internal\.coach_has_player[\s\S]+?\$\$;/i)?.[0];
    const parentPortal = await migration('20261011145140_coach_specialties_and_parent_portal.sql');
    const coachWrapper = parentPortal.match(/create or replace function internal\.is_coach_of_player[\s\S]+?\$\$;/i)?.[0];
    assert.ok(coachAccess && coachWrapper, 'use the existing coach assignment helpers');
    await db.exec(coachAccess + '\n' + coachWrapper);
    await db.exec('create policy coach_team_scope on public.players for select to authenticated using (internal.is_coach_of_player(id));');
    await db.exec(await migration('20261218223600_require_manager_player_status.sql'));
    await db.exec(await migration('20261219025000_activate_player_on_manager_proof_approval.sql'));

    const actor = id => db.query("select set_config('test.uid',$1,false)",[id]);
    const row = async id => (await db.query('select status,team_id from public.players where id=$1',[id])).rows[0];
    await actor(uid.accountant);
    await db.exec("update public.subscriptions set status='paid' where id='generic'; update public.payment_proofs set status='approved',reviewed_by='a' where id='generic';");
    assert.equal((await row('generic')).status,'inactive');

    await actor(uid.manager);
    for (const [id,expected] of [['single',{status:'active',team_id:'A'}],['renewal',{status:'active',team_id:'A'}],['archived',{status:'inactive',team_id:null}]]) {
      await db.query("update public.subscriptions set status='paid' where id=$1",[id]);
      if (id === 'single') assert.equal((await row(id)).status,'inactive');
      await db.query("update public.payment_proofs set status='approved',reviewed_by='m' where id=$1",[id]);
      assert.deepEqual(await row(id),expected);
    }
    await db.exec("update public.subscriptions set status='paid' where id in ('sibling-a','sibling-b'); update public.family_payment_receipts set status='approved',reviewed_by='m' where id='family';");
    assert.deepEqual(await row('sibling-a'),{status:'active',team_id:'A'});
    assert.deepEqual(await row('sibling-b'),{status:'active',team_id:'B'});

    await assert.rejects(db.exec("update public.subscriptions set status='paid' where id='unmatched'; update public.payment_proofs set status='approved',reviewed_by='m' where id='unmatched';"),/unique active birth-year category/);
    assert.equal((await db.query("select status from public.payment_proofs where id='unmatched'")).rows[0].status,'pending');
    assert.equal((await db.query("select status from public.subscriptions where id='unmatched'")).rows[0].status,'unpaid');

    await db.exec("set role authenticated");
    await actor(uid.coachA);
    assert.deepEqual((await db.query('select id from public.players order by id')).rows.map(r=>r.id),['renewal','sibling-a','single']);
    await actor(uid.coachB);
    assert.deepEqual((await db.query('select id from public.players order by id')).rows.map(r=>r.id),['sibling-b']);
  } finally { await db.close(); }
});
