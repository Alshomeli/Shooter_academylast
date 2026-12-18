import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration = await readFile(new URL('../supabase/migrations/20261217234927_munqidh_audit_hardening.sql', import.meta.url), 'utf8');
function section(start, end) {
  const first = migration.indexOf(start);
  const last = migration.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return migration.slice(first, last);
}
const setup = 'create schema internal; create role anon; create role authenticated; create role service_role;';
test('MUN-004 scheduled renewal bills eligible players once, honours price and skips ineligible periods', async () => {
  const db = new PGlite();
  try {
    await db.exec(setup + `
      create table players(id text primary key, status text, archived_at timestamptz, parent_id text);
      create table parents(id text primary key, user_id uuid);
      create table player_recurring_fees(player_id text primary key, monthly_amount numeric);
      create table subscriptions(id text primary key, player_id text, plan_type text, amount numeric, start_date date, end_date date, status text);
      insert into parents values ('family', gen_random_uuid());
      insert into players select x,case when x='inactive' then 'inactive' else 'active' end,
        case when x='archived' then now() end,'family'
        from unnest(array['custom','default','inactive','archived','free','old','current','later','unpaid']) x;
      insert into player_recurring_fees values ('custom',19.5),('free',0);
      insert into subscriptions
        select id,id,'monthly',25,d-63,d-case id when 'old' then 32 when 'current' then 0 when 'custom' then 31 else 1 end,
          case id when 'unpaid' then 'unpaid' else 'paid' end
        from players cross join (select (now() at time zone 'Asia/Bahrain')::date d) dates;
      insert into subscriptions select 'later2','later','monthly',25,d,d+30,'unpaid'
        from (select (now() at time zone 'Asia/Bahrain')::date d) dates;
    `);
    await db.exec(section('create or replace function internal.issue_player_monthly_renewal(', 'create or replace function public.issue_player_monthly_renewal('));
    await db.exec(section('create or replace function internal.issue_scheduled_monthly_renewals()', 'do $schedule$'));
    await db.exec(await readFile(new URL('../supabase/migrations/20261218013020_munqidh_renewal_active_player_guard.sql', import.meta.url), 'utf8'));
    for (const id of ['archived','inactive']) {
      await assert.rejects(db.query("select internal.issue_player_monthly_renewal($1,(now() at time zone 'Asia/Bahrain')::date,false)",[id]), /Active non-archived player required/);
    }
    const run = async () => (await db.query('select internal.issue_scheduled_monthly_renewals() as n')).rows[0].n;
    assert.equal(await run(), 2);
    assert.equal(await run(), 0);
    const rows = (await db.query("select player_id,amount::float8 as price,status from subscriptions where id like 'sub-renew-%' order by player_id")).rows;
    assert.deepEqual(rows, ['custom','default'].map(player_id => ({player_id,price:player_id==='custom'?19.5:25,status:'unpaid'})));
    await db.exec('grant usage on schema internal to authenticated; set role authenticated');
    await assert.rejects(run(), /permission denied/);
  } finally { await db.close(); }
});

test('MUN-005 dispatch validates destination, queue state and retry ceiling without network access', async () => {
  const db = new PGlite();
  try {
    await db.exec(setup + `
      create schema vault; create schema net;
      create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
      create table internal.telegram_registration_outbox(status text, attempts int);
      create table internal.telegram_staff_application_outbox(status text, attempts int);
      create table internal.telegram_login_outbox(status text, attempts int);
      create table internal.subscription_telegram_reminders(status text);
      create table net.calls(target text, action text, valid_header boolean, timeout_ms int);
      create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds int)
        returns bigint language sql as $$
          insert into net.calls values(url,body->>'action',headers->>'X-Shooter-Dispatch-Secret'='fixture',timeout_milliseconds);
          select 42::bigint;
        $$;
    `);
    await db.exec(section('CREATE OR REPLACE FUNCTION internal.dispatch_telegram_registration_outbox()', 'revoke all on function internal.dispatch_telegram_registration_outbox()'));
    const dispatch = async () => (await db.query('select internal.dispatch_telegram_registration_outbox() as result')).rows[0].result;
    await db.exec("insert into internal.telegram_registration_outbox values ('failed',4)");
    assert.equal(await dispatch(),null);
    await db.exec("insert into vault.decrypted_secrets values ('telegram_dispatch_secret','fixture'),('telegram_dispatch_project_ref','invalid/path')");
    assert.equal(await dispatch(),null);
    await db.exec("update vault.decrypted_secrets set decrypted_secret=repeat('a',20) where name='telegram_dispatch_project_ref'");
    assert.equal(Number(await dispatch()),42);
    await db.exec("update internal.telegram_registration_outbox set attempts=5");
    assert.equal(await dispatch(),null);
    await db.exec("insert into internal.subscription_telegram_reminders values ('queued')");
    assert.equal(Number(await dispatch()),42);
    const calls = (await db.query('select * from net.calls')).rows;
    assert.equal(calls.length,2);
    for (const call of calls) assert.deepEqual(call,{target:'https://aaaaaaaaaaaaaaaaaaaa.supabase.co/functions/v1/telegram-reply',action:'flush_registration_notifications',valid_header:true,timeout_ms:5000});
  } finally { await db.close(); }
});
