import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {PGlite} from '@electric-sql/pglite';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const migration=read('supabase/migrations/20261218021500_munqidh_telegram_delivery_guard.sql');
const source=read('supabase/functions/telegram-reply/index.ts').replace(/^import .*;\n/gm,'');
const setup=`
 create role anon; create role authenticated; create role service_role;
 create schema internal; create schema vault; create schema extensions;
 create table vault.decrypted_secrets(name text, decrypted_secret text);
 create function extensions.digest(text,text) returns bytea language sql as $$
   select sha256(convert_to($1,'UTF8')) $$;
 create function internal.telegram_identity(bigint) returns table(role text)
 language sql as $$ select case when $1=42 then 'manager' else 'coach' end $$;
 create table public.registration_applications(id uuid primary key default gen_random_uuid(),status text,submitted_at timestamptz default now());
 create table public.payment_proofs(id uuid primary key default gen_random_uuid(),status text,created_at timestamptz default now(),subscription_id text);
 create table internal.telegram_registration_outbox(application_id uuid primary key,status text,sent_at timestamptz,updated_at timestamptz,last_error text);
 create table internal.telegram_login_outbox(id uuid,login_audit_id text,queued_at timestamptz,status text,attempts int,sent_at timestamptz,updated_at timestamptz,last_error text);
 create table internal.subscription_telegram_reminders(id uuid,chat_id bigint,subscription_id text,recipient_role text,status text,attempted_at timestamptz,reminder_day date);
 create table public.staff(id text,role text,status text);
 create table internal.telegram_manager_bindings(staff_id text,active boolean,telegram_chat_id bigint);
 insert into public.staff values('m','manager','active');
 insert into internal.telegram_manager_bindings values('m',true,42);
 insert into public.registration_applications(status) values('pending');
 insert into internal.telegram_login_outbox(status,attempts) values('pending',0);
`;

test('MUN-005: no implicit network, schedule, legacy backfill or unsigned access',async()=>{
 assert.doesNotMatch(migration,/net\.http|cron\.|supabase\.co|haris\.recipient/i);
 const db=new PGlite();
 try {
  await db.exec(setup+ migration);
  await db.exec(migration);
  const one=async sql=>(await db.query(sql)).rows[0];
  assert.equal((await one('select count(*)::int n from internal.shooter_alert_v1')).n,0);
  assert.equal((await one('select delivery_opt_in from internal.telegram_login_outbox')).delivery_opt_in,false);
  for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(one("select public.shooter_alerts_v1('pending',42)"),{code:'42501'});
   await assert.rejects(one("select public.shooter_delivery_v2('x','claim')"),{code:'42501'});
   await db.exec('reset role');
  }
  await db.exec('set role service_role');
  assert.deepEqual((await one("select public.shooter_alerts_v1('claim_v2') x")).x,{error:'auth'});
  assert.deepEqual((await one("select public.shooter_alerts_v1('pending',41) x")).x,{error:'denied'});
  assert.equal((await one("select public.shooter_alerts_v1('pending',42) x")).x.reg,1);
  await assert.rejects(one("select public.shooter_delivery_v2('x','claim')"),{code:'42501'});
 }finally{await db.close()}
});

test('MUN-005: real handler and SQL token lifecycle with a simulated Telegram endpoint',async t=>{
 const db=new PGlite();
 try{
  await db.exec(setup+migration+`
   insert into vault.decrypted_secrets values('telegram_dispatch_secret','fixture');
   -- Isolate registration assertions from the evening report at 21:00.
   insert into internal.shooter_evening_v1(report_day) values((now() at time zone 'Asia/Bahrain')::date);
  `);
  let handler,mode,attempts=0,token;
  const sql=async(q,args=[])=>(await db.query(q,args)).rows[0];
  const claimSql=async(op,digest,claim=null)=>{
   await db.exec('set role service_role');
   try{return (await sql('select public.shooter_alerts_v1($1,null,$2,$3) x',[op,digest,claim])).x}
   finally{await db.exec('reset role')}
  };
  const deno={env:{get:()=> 'fixture'},serve:f=>handler=f};
  const digest=(await sql("select encode(extensions.digest('fixture','sha256'),'hex') d")).d;
  const mock=async(url,opts)=>{
   const data=JSON.parse(opts.body);
   if(url.endsWith('/shooter_alerts_v1')){
    if(mode==='lostAck' && data.p_op==='ack')throw Error('lost acknowledgement');
    const result=await claimSql(data.p_op,data.p_digest,data.p_claim);
    if(result.claim)token=result.claim;
    return Response.json(result);
   }
   if(!url.endsWith('/sendMessage'))throw Error('unexpected endpoint');
   attempts++;
   if(mode==='disconnect')throw Error('simulated network loss');
   if(mode==='badjson')return new Response('broken');
   if(mode==='limited'||mode==='longWait')return Response.json({ok:false,error_code:429,parameters:{retry_after:mode==='limited'?30:360}},{status:429});
   if(mode==='server')return new Response('{}',{status:503});
   return Response.json({ok:true,result:{chat:{type:mode==='group'?'group':'private',id:mode==='wrong'?43:42}}});
  };
  Function('Deno','fetch',stripTypeScriptTypes(source))(deno,mock);
  const send=async()=>handler(new Request('https://fixture',{method:'POST',
    headers:{'X-Shooter-Dispatch-Secret':'fixture'},body:JSON.stringify({action:'flush_registration_notifications'})}));
  const fresh=()=>db.exec(`
    insert into public.registration_applications(status) values('pending');
    insert into internal.telegram_registration_outbox(application_id,status)
     select ref,'pending' from internal.shooter_alert_v1 on conflict do nothing;
  `);
  const forceDue=()=>db.exec("update internal.shooter_alert_v1 set due=now()-interval '1 minute' where first_sent is null");
  const latest=()=>sql('select * from internal.shooter_alert_v1 order by queued desc limit 1');
  assert.deepEqual(await claimSql('claim',digest),{error:'unknown'});
  assert.deepEqual(await claimSql('claim_v2','wrong'),{error:'auth'});
  await t.test('ambiguous recipient, inactive manager and old alerts do not send',async()=>{
   await fresh();
   await db.exec("insert into internal.telegram_manager_bindings values('m',true,43)");
   await send();
   await db.exec("update internal.telegram_manager_bindings set active=false where telegram_chat_id=43; update public.staff set status='inactive'");
   await send();
   await db.exec("update public.staff set status='active'; update internal.shooter_alert_v1 set queued=now()-interval '2 days'");
   await send();
   assert.equal(attempts,0);
  });
  for(const scenario of ['disconnect','server','badjson','wrong','group','longWait','lostAck']){
   await t.test(scenario+' cannot be replayed even after the old lease expires',async()=>{
    const before=attempts;mode=scenario;await fresh();
    assert.equal((await send()).status,503);
    const row=await latest();
    assert.equal(row.due,null);
    if(mode==='lostAck')assert.equal(row.claim,token);
    else assert.equal(row.review_reason,'unconfirmed');
    await forceDue();
    assert.equal((await send()).status,200);
    assert.equal(attempts,before+1);
   });
  }
  await t.test('explicit rate limit waits four minutes, fifth rejection parks the event',async()=>{
   mode='limited';await fresh();const before=attempts;
   for(let n=1;n<=5;n++){
    assert.equal((await send()).status,503);
    const row=await latest();
    assert.equal(row.tries,n);
    if(n<5)assert.ok((await sql("select due>now()+interval '3 minutes' ok from internal.shooter_alert_v1 order by queued desc limit 1")).ok);
    else assert.equal(row.review_reason,'exhausted');
    assert.deepEqual(await claimSql('retry',digest,token),{ok:false});
    await send();assert.equal(attempts,before+n);await forceDue();
   }
   await send();assert.equal(attempts,before+5);
  });
  await t.test('a valid reply finishes once, stale acknowledgements have no effect',async()=>{
   mode='success';await fresh();const before=attempts;
   assert.equal((await send()).status,200);
   assert.deepEqual(await claimSql('ack',digest,token),{ok:false});
   assert.deepEqual(await claimSql('retry',digest,token),{ok:false});
   await send();assert.equal(attempts,before+1);
   assert.equal((await sql("select count(*)::int n from internal.telegram_registration_outbox where status='sent'")).n,1);
  });
  await t.test('processing a proof invalidates a claim before finalization',async()=>{
   await db.exec("insert into public.payment_proofs(status) values('pending')");
   const batch=await claimSql('claim_v2',digest);
   assert.equal(batch.newproof,1);
   assert.deepEqual(await claimSql('claim_v2',digest),{skip:true});
   await db.exec("update public.payment_proofs set status='approved'");
   assert.deepEqual(await claimSql('retry',digest,batch.claim),{ok:false});
  });
 }finally{await db.close()}
});

test('MUN-005: dispatch routing wakes proof-only and future queues, but never historical or held events',async()=>{
 const db=new PGlite();
 try{
  await db.exec(setup+migration+
   read('supabase/migrations/20261218021815_munqidh_telegram_dispatch_routing.sql')+`
   create schema net;
   create table net.calls(endpoint text,action text,timeout int);
   create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer)
   returns bigint language sql as $$
     insert into net.calls values(url,body->>'action',timeout_milliseconds);
     select count(*) from net.calls;
   $$;
   insert into internal.shooter_evening_v1(report_day) values((now() at time zone 'Asia/Bahrain')::date);
   insert into public.payment_proofs(status) values('pending');
  `);
  const query=async s=>(await db.query(s)).rows[0];
  const pending=()=>query('select internal.dispatch_telegram_registration_outbox() as result');
  const future=()=>query('select internal.dispatch_future_telegram_v2() as result');
  assert.equal((await pending()).result,null);
  assert.equal((await future()).result,null);
  await db.exec("insert into vault.decrypted_secrets values('telegram_dispatch_secret','fixture'),('telegram_dispatch_project_ref','invalid/path')");
  assert.equal((await pending()).result,null);
  await db.exec("update vault.decrypted_secrets set decrypted_secret=repeat('a',20) where name='telegram_dispatch_project_ref'");
  assert.ok((await pending()).result);
  assert.equal((await future()).result,null);
  await db.exec("update internal.shooter_alert_v1 set claim=gen_random_uuid()");
  assert.equal((await pending()).result,null);
  await db.exec("update internal.shooter_alert_v1 set claim=null,review_reason='unconfirmed'");
  assert.equal((await pending()).result,null);
  await db.exec("insert into internal.subscription_telegram_reminders(id,status,reminder_day,delivery_opt_in) values(gen_random_uuid(),'queued',(now() at time zone 'Asia/Bahrain')::date,true)");
  assert.ok((await future()).result);
  await assert.rejects(query('select internal.dispatch_future_telegram_v2(true)'),/unactivated queues/);
  const calls=(await db.query('select * from net.calls')).rows;
  assert.deepEqual(calls.map(x=>x.action),['flush_registration_notifications','flush_future_notifications']);
  assert.ok(calls.every(x=>x.endpoint==='https://aaaaaaaaaaaaaaaaaaaa.supabase.co/functions/v1/telegram-reply'&&x.timeout===30000));
 }finally{await db.close()}
});
