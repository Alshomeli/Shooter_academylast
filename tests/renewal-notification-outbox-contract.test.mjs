import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(
  new URL(
    '../supabase/migrations/20261219070000_renewal_notification_outbox_v1.sql',
    import.meta.url,
  ),
  'utf8',
);
const config = await readFile(
  new URL('../supabase/config.toml', import.meta.url),
  'utf8',
);

test('renewal notifications ship disabled and dry-run by default', () => {
  assert.match(sql, /enabled boolean not null default false/);
  assert.match(sql, /dry_run boolean not null default true/);
  assert.match(sql, /whatsapp_enabled boolean not null default false/);
  assert.match(sql, /telegram_enabled boolean not null default false/);
  assert.match(sql, /cron\.alter_job\(v_job_id, active := false\)/);
});

test('whatsapp requires recorded opt-in and dedupe is per subscription', () => {
  assert.match(sql, /whatsapp_opt_in boolean not null default false/);
  assert.match(sql, /whatsapp_consent_source/);
  assert.match(
    sql,
    /unique \(subscription_id, channel, milestone_offset\)/,
  );
  assert.match(sql, /array\[-7,-3,-1,0,3,7\]/);
});

test('external claim/finish/status RPCs are service-role only', () => {
  for (const fn of [
    'renewal_notification_claim',
    'renewal_notification_finish',
    'renewal_notification_provider_status',
  ]) {
    assert.match(
      sql,
      new RegExp(
        `grant execute on function public\\.${fn}\\([\\s\\S]*?to service_role`,
      ),
    );
  }
  assert.match(
    sql,
    /revoke all on internal\.renewal_notification_settings,[\s\S]*?internal\.renewal_notification_outbox,[\s\S]*?from public, anon, authenticated/,
  );
});

test('pending payment evidence suppresses reminders', () => {
  assert.match(sql, /payment_proofs pp[\s\S]*?pp\.status = 'pending'/);
  assert.match(
    sql,
    /family_payment_receipt_items[\s\S]*?r\.status = 'pending'/,
  );
});

test('dispatch function authenticates itself with verify_jwt off', () => {
  assert.match(
    config,
    /\[functions\.renewal-notifications-dispatch\]\s*\nverify_jwt = false/,
  );
});
