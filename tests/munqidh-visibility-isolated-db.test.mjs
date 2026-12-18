import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const sql = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const previous = await sql('20261108090000_restrict_subscription_select_to_management_and_parent');
const repair = await sql('20261218004215_munqidh_restore_subscription_visibility');
for (const history of ['legacy', 'November policy']) {
  test('Subscription visibility for staff and two families after ' + history, async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create role authenticated;
        create schema auth;
        create schema internal;
        create function auth.uid() returns uuid language sql stable as $$select current_setting('qa.subject')::uuid$$;
        create function internal.has_role(roles text[]) returns boolean language sql stable as $$select current_setting('qa.role')=any(roles)$$;
        create table parents(id text primary key, user_id uuid);
        create table players(id text primary key, parent_id text);
        create table subscriptions(id text primary key, player_id text);
        insert into parents values ('a','00000000-0000-4000-8000-000000000001'),('b','00000000-0000-4000-8000-000000000002');
        insert into players values ('one','a'),('two','a'),('three','b');
        insert into subscriptions values ('s1','one'),('s2','two'),('s3','three');
        alter table subscriptions enable row level security;
        grant usage on schema auth,internal to authenticated;
        grant select on subscriptions, players, parents to authenticated;
        create policy select_subscriptions_authenticated on subscriptions for select to authenticated using (true);
        create policy keep_writes on subscriptions for update to authenticated using (false);
      `);
      if (history !== 'legacy') await db.exec(previous);
      await db.exec(repair);
      await db.exec(repair);
      assert.equal((await db.query("select count(*)::int n from pg_policies where tablename='subscriptions' and policyname='keep_writes'")).rows[0].n,1);
      await db.exec('set role authenticated');
      for (const [role,subject,expected] of [
        ['manager',3,['s1','s2','s3']], ['accountant',3,['s1','s2','s3']],
        ['receptionist',3,[]], ['coach',3,[]], ['parent',1,['s1','s2']], ['parent',2,['s3']], ['parent',3,[]]
      ]) {
        await db.query("select set_config('qa.role',$1,false), set_config('qa.subject',$2,false)", [role,'00000000-0000-4000-8000-00000000000'+subject]);
        assert.deepEqual((await db.query('select id from subscriptions order by id')).rows.map(x=>x.id),expected,role);
      }
    } finally { await db.close(); }
  });
}
