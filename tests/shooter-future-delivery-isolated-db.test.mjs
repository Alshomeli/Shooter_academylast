import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {stripTypeScriptTypes} from 'node:module';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('only opt-in events for eligible private recipients can be claimed and finished once', async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema internal;
    create function public.shooter_alerts_v1(p_op text,p_digest text) returns jsonb language sql as $$
      select jsonb_build_object('ok',p_op='auth' and p_digest='fixture') $$;
    create table internal.telegram_login_outbox(id uuid default gen_random_uuid(),login_audit_id text,
      status text default 'pending',attempts int default 0,queued_at timestamptz default now(),
      updated_at timestamptz,sent_at timestamptz,last_error text);
    create table internal.subscription_telegram_reminders(id uuid default gen_random_uuid(),
      subscription_id text,reminder_day date default (now() at time zone 'Asia/Bahrain')::date,
      chat_id bigint,recipient_role text,status text default 'queued',attempted_at timestamptz);
    create table public.login_audit_logs(id text,action text);
    create table public.staff(id text,role text,status text);
    create table internal.telegram_manager_bindings(staff_id text,active boolean,telegram_chat_id bigint);
    create table public.players(id text,status text,archived_at timestamptz,parent_id text);
    create table public.parents(id text,status text,user_id text);
    create table public.subscriptions(id text,player_id text,start_date date,status text);
    create table public.payment_proofs(subscription_id text,status text);
    create table public.family_payment_receipt_items(subscription_id text,receipt_id text);
    create table public.family_payment_receipts(id text,status text);
    create table public.telegram_user_links(chat_id bigint,user_id text,is_active boolean,role text);
    insert into public.staff values('s','manager','active');
    insert into internal.telegram_manager_bindings values('s',true,42);
    insert into public.login_audit_logs values('old','login'),('fresh','login'),('paused','login');
    insert into internal.telegram_login_outbox(login_audit_id) values('old');
    insert into public.players values('p','active',null,'a');
    insert into public.parents values('a','active','u');
    insert into public.subscriptions values('sub','p',current_date-1,'unpaid');
    insert into public.telegram_user_links values(33,'u',true,'parent');
    insert into internal.subscription_telegram_reminders(subscription_id,chat_id,recipient_role) values('sub',33,'parent');
  `);
  await db.exec(read('supabase/migrations/20261215013000_telegram_future_queue.sql'));
  async function call(op='claim',id=null,role='service_role',digest='fixture'){
    await db.exec('set role '+role);
    try{return (await db.query('select public.shooter_delivery_v2($1,$2,$3) data',[digest,op,id])).rows[0].data}
    finally{await db.exec('reset role')}
  }
  for(const role of ['anon','authenticated'])await assert.rejects(call('claim',null,role),{code:'42501'});
  await assert.rejects(call('claim',null,'service_role','wrong'),{code:'42501'});
  await db.exec("insert into internal.telegram_login_outbox(login_audit_id) values('paused')");
  assert.deepEqual(await call(),{empty:true});
  await db.exec(`
   alter table internal.telegram_login_outbox alter column delivery_opt_in set default true;
   alter table internal.subscription_telegram_reminders alter column delivery_opt_in set default true;
   insert into internal.telegram_login_outbox(login_audit_id) values('fresh');
   insert into internal.subscription_telegram_reminders(subscription_id,chat_id,recipient_role) values('sub',33,'parent');
   update staff set status='inactive';update players set status='inactive';
  `);
  assert.deepEqual(await call(),{empty:true});
  await db.exec("update staff set status='active'");
  const login=await call();
  assert.equal(login.logins,1);assert.equal(login.chat,'42');
  assert.deepEqual(await call(),{empty:true});
  assert.deepEqual(await call('sent',login.claim),{ok:true});
  assert.deepEqual(await call('sent',login.claim),{ok:false});
  await db.exec("update players set status='active';update telegram_user_links set is_active=false");
  assert.deepEqual(await call(),{empty:true});
  await db.exec("update telegram_user_links set is_active=true;update subscriptions set status='paid'");
  assert.deepEqual(await call(),{empty:true});
  await db.exec("update subscriptions set status='unpaid',start_date=current_date+2");
  assert.deepEqual(await call(),{empty:true});
  await db.exec("update subscriptions set start_date=current_date-1;insert into payment_proofs values('sub','pending')");
  assert.deepEqual(await call(),{empty:true});
  await db.exec("update payment_proofs set status='rejected';insert into family_payment_receipt_items values('sub','one');insert into family_payment_receipts values('one','pending')");
  assert.deepEqual(await call(),{empty:true});
  await db.exec("update family_payment_receipts set status='rejected'");
  const reminder=await call();
  assert.equal(reminder.dues,1);assert.equal(reminder.chat,'33');
  assert.deepEqual(await call('failed',reminder.claim),{ok:true});
  assert.deepEqual(await call(),{empty:true});
  assert.equal((await db.query("select count(*)::int n from internal.telegram_login_outbox where status='pending' and attempts=0")).rows[0].n,2);
  assert.equal((await db.query("select count(*)::int n from internal.subscription_telegram_reminders where status='queued'")).rows[0].n,1);
 }finally{await db.close()}
});

test('independent signed dispatch only acknowledges the expected private chat', async()=>{
 let handler,receipt='99',calls=[];
 const deno={env:{get:()=> 'fixture'},serve:f=>handler=f};
 const mock=async(url,opts)=>{
  const body=JSON.parse(opts.body);
  if(url.endsWith('/shooter_alerts_v1'))return Response.json({skip:true});
  if(url.endsWith('/shooter_delivery_v2')){
   calls.push(body.p_op);
   return Response.json(body.p_op==='claim'?{chat:'42',claim:'sample',logins:1,dues:0}:{ok:true});
  }
  if(url.endsWith('/sendMessage')){
   calls.push('send');assert.equal(body.protect_content,true);
   return Response.json({ok:true,result:{chat:{type:'private',id:receipt}}});
  }
  throw Error('unexpected mock endpoint');
 };
 const src=read('supabase/functions/telegram-reply/index.ts').replace(/^import .*;\n/gm,'');
 Function('Deno','fetch',stripTypeScriptTypes(src))(deno,mock);
 const request=(action='flush_future_notifications',signed=true)=>handler(new Request('https://fixture',{
  method:'POST',headers:signed?{'X-Shooter-Dispatch-Secret':'mock'}:{},body:JSON.stringify({action})}));
 assert.equal((await request('flush_registration_notifications')).status,200);
 assert.equal((await request('flush_future_notifications',false)).status,401);
 assert.deepEqual(calls,[]);
 assert.equal((await request()).status,503);assert.deepEqual(calls,['claim','send','failed']);
 calls=[];receipt='42';
 assert.equal((await request()).status,204);assert.deepEqual(calls,['claim','send','sent']);
});
