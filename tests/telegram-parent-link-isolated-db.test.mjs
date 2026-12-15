import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const sql = name => read('supabase/migrations/' + name + '.sql');

test('parent private link, confirmation, daily reminder, disconnect and relink', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema internal; create schema auth; create schema extensions;
      grant usage on schema internal,auth,extensions to authenticated;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
      create function extensions.digest(text,text) returns bytea language sql as $$select sha256(convert_to($1,'UTF8'))$$;
      create table staff(id text, user_id uuid, role text, status text, name text);
      create table parents(id text, user_id uuid, status text, name text);
      grant select on staff,parents to authenticated;
      insert into auth.users values(gen_random_uuid()), (gen_random_uuid());
      insert into parents select row_number() over ()::text,id,'active','Synthetic' from auth.users;
      select set_config('test.actor',(select user_id::text from parents where id='1'),false);
      create table players(id text, parent_id text, status text, archived_at timestamptz, name text);
      create table subscriptions(id text primary key,player_id text,amount numeric,start_date date,status text);
      create table notifications(id text primary key,title text,message text,timestamp text,type text,read boolean,recipient_user_id uuid);
      create table internal.telegram_manager_bindings(staff_id text,active boolean,telegram_chat_id bigint);
      insert into players values('p','1','active',null,'Synthetic');
      insert into subscriptions values('sub','p',10,current_date-1,'unpaid');
    `);
    await db.exec(sql('20260930113533_telegram_role_linking_for_daily_operations').split('create or replace function internal.telegram_role_for_user')[0]);
    await db.exec('grant update on telegram_user_links to authenticated');
    await db.exec(sql('20260930114051_telegram_link_codes_explicit_deny_policy'));
    await db.exec(sql('20260930115817_telegram_staff_only_identity_codes'));
    await db.exec(sql('20260930113605_telegram_role_operations_rpc').split('create or replace function public.telegram_set_training_attendance')[0]);
    await db.exec(sql('20260930122520_telegram_self_service_disconnect'));
    await db.exec(sql('20260930134844_make_telegram_link_code_security_invoker'));
    await db.exec(sql('20260930134930_fix_invoker_telegram_role_resolution'));
    await db.exec(sql('20260930134958_grant_minimal_link_code_select_for_invoker'));
    await db.exec(sql('20261213144747_telegram_platform_roles_daily_reports_and_reviewed_attendance').split('create table internal.tg_rollcall_v1')[0]);
    await db.exec(sql('20261215111000_telegram_single_link_insert_policy'));
    await db.exec(sql('20261021025817_daily_due_reminders').split('create or replace function public.telegram_claim_subscription_reminders')[0]);
    await db.exec(sql('20261215011500_active_due_alerts').slice(sql('20261215011500_active_due_alerts').indexOf('do $patch$')));
    const queryAs = async (role, statement, params=[]) => {
      await db.exec('set role ' + role);
      try { return (await db.query(statement,params)).rows; }
      finally { await db.exec('reset role'); }
    };
    const own = statement => queryAs('authenticated',statement);
    const generate = async () => (await own('select create_telegram_link_code() code'))[0].code;
    const linked = async () => (await own('select * from telegram_my_connection()'))[0]?.is_active;
    const messages = [];
    let webhook;
    const fakeFetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith('/telegram_identity')) return Response.json(await queryAs('service_role','select * from telegram_identity($1)',[body.p_chat_id]));
      if (url.endsWith('/telegram_consume_link_code')) return Response.json(await queryAs('service_role','select * from telegram_consume_link_code($1,$2)',[body.p_code,body.p_chat_id]));
      if (url.endsWith('/sendMessage')) { messages.push(body); return Response.json({ok:true}); }
      throw Error('Unexpected fixture call');
    };
    const source = read('supabase/functions/telegram-reply/index.ts').replace(/^import .*;\n/gm,'');
    new Function('Deno','fetch','splitMessages',stripTypeScriptTypes(source))(
      {env:{get:()=> 'fixture'},serve:fn=>{webhook=fn;}}, fakeFetch, text=>[text]);
    const link = async (code, id=42, type='private') => webhook(new Request('https://fixture.invalid',{
      method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'fixture'},
      body:JSON.stringify({message:{chat:{id,type},from:{id},text:'/link '+code}}),
    }));
    const code = await generate();
    assert.match(code,/^[A-F0-9]{8}$/);
    await link(code,42,'group');
    assert.equal(messages.length,0);
    await link(code);
    assert.match(messages.at(-1).text,/تم ربط/);
    assert.equal(await linked(),true);
    await link(code,43);
    assert.match(messages.at(-1).text,/غير صالح/);
    await db.exec('select internal.queue_daily_subscription_reminders(); select internal.queue_daily_subscription_reminders()');
    const queued = async () => (await db.query("select count(*)::int n from internal.subscription_telegram_reminders where chat_id=42 and recipient_role='parent'")).rows[0].n;
    assert.equal(await queued(),1);
    await db.exec("insert into telegram_user_links(user_id,chat_id,role,telegram_user_code) select user_id,99,'parent','fixture' from parents where id='2'");
    await own('select disconnect_my_telegram()');
    assert.equal(await linked(),true,'reproduce the original no-op under RLS');
    await db.exec(sql('20261215120500_confirm_telegram_self_disconnect'));
    await assert.rejects(queryAs('anon','select disconnect_my_telegram()'),{code:'42501'});
    const pending = await generate();
    assert.equal((await own('select disconnect_my_telegram() ok'))[0].ok,true);
    assert.equal(await linked(),false);
    assert.equal((await db.query('select is_active from telegram_user_links where chat_id=99')).rows[0].is_active,true);
    await link(pending);
    assert.equal(await linked(),false);
    await db.exec("update internal.subscription_telegram_reminders set reminder_day=reminder_day-1; select internal.queue_daily_subscription_reminders()");
    assert.equal(await queued(),1);
    await link(await generate());
    assert.equal(await linked(),true);
  } finally { await db.close(); }
});
