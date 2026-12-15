import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import test from 'node:test';
import assert from 'node:assert/strict';

test('link codes retain own role, owner, expiry and unused checks across a restore', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261215111000_telegram_single_link_insert_policy.sql', import.meta.url), 'utf8');
  const db = new PGlite();
  let snapshot;
  try {
    await db.exec(`
      create role authenticated;
      create schema auth;
      create function auth.uid() returns text language sql stable as $$select 'self'::text$$;
      create function public.my_telegram_staff_role() returns text language sql stable
        as $$select current_setting('test.role')$$;
      create table public.telegram_link_codes(user_id text,role text,consumed_at timestamptz,expires_at timestamptz);
      alter table public.telegram_link_codes enable row level security;
      grant usage on schema auth to authenticated;
      grant insert on public.telegram_link_codes to authenticated;
      create policy telegram_link_codes_insert_own_staff_role on public.telegram_link_codes for insert to authenticated with check (false);
      create policy telegram_operational_roles_own_code on public.telegram_link_codes for insert to authenticated with check (false);
    `);
    await db.exec(migration);
    await db.exec(migration);
    snapshot = await db.dumpDataDir();
  } finally { await db.close(); }
  const restored = new PGlite({ loadDataDir: snapshot });
  try {
    const policies = await restored.query("select policyname from pg_policies where tablename='telegram_link_codes'");
    assert.equal(policies.rows.length, 1);
    await restored.exec('set role authenticated');
    const insert = (role, owner='self', minutes=11, consumed=false) => restored.query(
      "insert into public.telegram_link_codes values ($1,$2,case when $3 then now() end, now()+ $4::int * interval '1 minute')",
      [owner,role,consumed,minutes]);
    const denied = promise => assert.rejects(promise, {code:'42501'});
    for (const role of ['manager','parent','coach','accountant','receptionist']) {
      await restored.query("select set_config('test.role',$1,false)", [role]);
      await insert(role);
      await denied(insert(role,'other'));
      await denied(insert(role === 'parent' ? 'coach' : 'parent'));
      await denied(insert(role,'self',0));
      await denied(insert(role,'self',12));
      await denied(insert(role,'self',10,true));
    }
    await restored.exec("set test.role = 'unknown'");
    await denied(insert('unknown'));
  } finally { await restored.close(); }
});
