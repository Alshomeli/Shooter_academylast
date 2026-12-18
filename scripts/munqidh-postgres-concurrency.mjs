// Disposable PostgreSQL service only. No project URL, real account or external credential.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';

const password = 'munqidh_ci_fixture_only';
const args = ['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p','54329','-U','postgres','-d','munqidh_qa'];
const env = {PATH: process.env.PATH, PGPASSWORD: password, PGCONNECT_TIMEOUT:'5', PGOPTIONS:'-c statement_timeout=25000 -c lock_timeout=15000'};
const sync = (sql) => execFileSync('psql', args, {input:sql,encoding:'utf8',env,timeout:30000}).trim();
assert.equal(sync("select current_database()||':'||inet_server_port()||':'||current_user;"),'munqidh_qa:5432:postgres');
assert.equal(sync("select count(*) from information_schema.tables where table_schema='public';"),'0','requires an empty disposable database');
const uid = '00000000-0000-4000-8000-000000000001';
const source = readFileSync(new URL('../supabase/migrations/20261217234927_munqidh_audit_hardening.sql',import.meta.url),'utf8');
const renew = readFileSync(new URL('../supabase/migrations/20261218013020_munqidh_renewal_active_player_guard.sql',import.meta.url),'utf8');
function section(start,end) {
 const a=source.indexOf(start), b=source.indexOf(end,a);
 assert.ok(a>=0 && b>a);
 return source.slice(a,b);
}
sync(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create schema internal;
 grant usage on schema auth,internal to authenticated;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table public.staff(user_id uuid,role text,status text);
 insert into staff values ('${uid}','manager','active');
 create table public.players(id text primary key,status text,archived_at timestamptz,parent_id text);
 create table public.parents(id text primary key,user_id uuid);
 create table public.player_recurring_fees(player_id text primary key,monthly_amount numeric);
 create table public.subscriptions(id text primary key,player_id text,plan_type text,amount numeric,start_date date,end_date date,status text);
 create table public.notifications(id text primary key,title text,message text,timestamp text,type text,read boolean,recipient_user_id uuid);
 insert into parents values('qa-parent',gen_random_uuid());
 insert into players values('qa-commit','active',null,'qa-parent'),('qa-rollback','active',null,'qa-parent');
 insert into player_recurring_fees values('qa-commit',19.5);
 create table public.ai_action_requests(id uuid primary key default gen_random_uuid(),user_id uuid,operation text,payload jsonb,status text default 'pending',result jsonb,expires_at timestamptz default now()+interval '10 minutes',executed_at timestamptz,execution_started_at timestamptz,error_code text);
 create table public.business_effects(id uuid,operation text);
 create function public.approve_registration_application(uuid) returns jsonb language sql as $$insert into public.business_effects values ($1,'approve') returning jsonb_build_object('id',$1)$$;
 create function public.review_registration_application(uuid,text,text) returns jsonb language sql as $$insert into public.business_effects values ($1,'review') returning jsonb_build_object('id',$1)$$;
 create function public.record_attendance_entry(text,date,text,text,text,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.record_subscription_payment(text,numeric,text,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.publish_player_evaluation(uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.create_subscription_entry(text,text,date) returns jsonb language sql as $$select '{}'::jsonb$$;
 `);
sync(section('create or replace function internal.issue_player_monthly_renewal(', 'create or replace function internal.issue_scheduled_monthly_renewals()'));
sync(renew);
sync("revoke all on function public.issue_player_monthly_renewal(text,date) from public,anon; grant execute on function public.issue_player_monthly_renewal(text,date) to authenticated;");
sync(source.slice(source.indexOf('-- MUN-009:')));

function session(name) {
 const child=spawn('psql',args,{env:{...env,PGAPPNAME:name},stdio:['pipe','pipe','pipe']});
 let output='', error='', done=false, code;
 child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
 child.stdout.on('data',s=>output+=s); child.stderr.on('data',s=>error+=s);
 child.on('error',e=>{error+=e.message;done=true;code=-1});
 child.on('close',c=>{done=true;code=c});
 child.stdin.on('error',()=>{});
 return {
  send(sql){assert.ok(!done,error);child.stdin.write(sql+'\n')},
  async wait(marker) {
   for(let i=0;i<200;i++){if(output.split(/\r?\n/).includes(marker))return; if(done)throw Error(name+' exited '+code+': '+error); await sleep(50)}
   throw Error(name+' did not reach '+marker+': '+error);
  },
  result(){const line=output.split(/\r?\n/).find(x=>x.startsWith('RESULT:'));assert.ok(line,output);return line.slice(7)},
  finish(){child.stdin.end()},
  kill(){if(!done)child.kill()},
  async failed(pattern){for(let i=0;i<200;i++){if(done){assert.notEqual(code,0,error);assert.match(error,pattern);return}await sleep(50)}throw Error(name+' did not fail')},
  async closed(){for(let i=0;i<200;i++){if(done){assert.equal(code,0,error);return}await sleep(50)}throw Error(name+' did not exit')}
 };
}
const setupActor="begin; set local role authenticated; select set_config('test.uid','"+uid+"',true);";
async function assertBlocked(label){
 let blocked=false;
 for(let i=0;i<50;i++){
  blocked=sync(`select exists(select from pg_stat_activity s
    join pg_stat_activity f on f.pid=any(pg_blocking_pids(s.pid))
    where s.application_name='munq-second' and f.application_name='munq-first'
    and s.pid<>f.pid and s.wait_event_type='Lock');`)==='t';
  if(blocked)break;
  await sleep(100);
 }
 assert.ok(blocked,label+': second connection must actually block on first');
}
async function parallel(label, expression, rollback=false) {
 const first=session('munq-first'), second=session('munq-second');
 try{
  first.send(setupActor+" select 'RESULT:'||("+expression+")::text; select 'FIRST_READY';");
  await first.wait('FIRST_READY');
  second.send(setupActor+" select 'SECOND_STARTED'; select 'RESULT:'||("+expression+")::text; commit; select 'SECOND_DONE';");
  await second.wait('SECOND_STARTED');
  await assertBlocked(label);
  first.send((rollback?'rollback':'commit')+"; select 'FIRST_DONE';");
  await first.wait('FIRST_DONE');
  await second.wait('SECOND_DONE');
  const results=[first.result(),second.result()];
  first.finish();second.finish();
  await Promise.all([first.closed(),second.closed()]);
  console.log('PASS '+label+' — PostgreSQL observed two distinct sessions and blocking; first '+(rollback?'rolled back':'committed'));
  return results;
 }finally{first.kill();second.kill()}
}

const today="(now() at time zone 'Asia/Bahrain')::date";
for(const rollback of [false,true]){
 const player=rollback?'qa-rollback':'qa-commit';
 const [a,b]=await parallel('renewal '+player,`public.issue_player_monthly_renewal('${player}',${today})`,rollback);
 assert.equal(a===b,!rollback,'committed request replay must return stored ID; rolled-back ID must not persist');
 const info=JSON.parse(sync(`select jsonb_build_object('count',count(*),'id',min(id),'amount',min(amount),
   'notices',(select count(*) from notifications n join subscriptions s on n.id='notif-renewal-'||s.id where s.player_id='${player}'))
   from subscriptions where player_id='${player}';`));
 assert.deepEqual(info,{count:1,id:b,amount:rollback?25:19.5,notices:1});
}
for(const rollback of [false,true]){
 const target=rollback?'00000000-0000-4000-8000-000000000012':'00000000-0000-4000-8000-000000000011';
 const req=sync(`insert into ai_action_requests(user_id,operation,payload) values('${uid}','approve_registration',jsonb_build_object('applicationId','${target}')) returning id;`);
 const [a,b]=await parallel('atomic action '+(rollback?'rollback':'commit'),`public.execute_ai_action_v2('${req}',true)`,rollback);
 assert.deepEqual(JSON.parse(a),JSON.parse(b));
 assert.equal(JSON.parse(b).status,'executed');
 assert.equal(sync(`select count(*) from business_effects where id='${target}';`),'1');
 assert.equal(sync(`select count(*) from ai_action_requests where id='${req}' and status='executed' and executed_at is not null;`),'1');
}
console.log('PASS all four genuine two-session concurrency scenarios; exactly one committed business effect each.');

// Reproduce the previous authorization race, then prove the replacement blocks it.
async function roleRevocation(expectDenied){
 const target=expectDenied?'00000000-0000-4000-8000-000000000014':'00000000-0000-4000-8000-000000000013';
 const req=sync(`insert into ai_action_requests(user_id,operation,payload) values('${uid}','approve_registration',jsonb_build_object('applicationId','${target}')) returning id;`);
 const first=session('munq-first'), second=session('munq-second');
 try{
  first.send(`begin; select id from public.ai_action_requests where id='${req}' for update; select 'FIRST_READY';`);
  await first.wait('FIRST_READY');
  second.send(setupActor+` select 'SECOND_STARTED'; select 'RESULT:'||public.execute_ai_action_v2('${req}',true)::text; commit; select 'SECOND_DONE';`);
  await second.wait('SECOND_STARTED');
  await assertBlocked('role revocation');
  // In this isolated fixture the staff revocation commits while the action row stays locked.
  sync(`update public.staff set status='inactive' where user_id='${uid}';`);
  first.send("commit; select 'FIRST_DONE';");await first.wait('FIRST_DONE');
  first.finish();await first.closed();
  if(expectDenied){
   second.finish();await second.failed(/Active staff required/);
   assert.equal(sync(`select count(*) from business_effects where id='${target}';`),'0');
   assert.equal(sync(`select status from ai_action_requests where id='${req}';`),'pending');
   console.log('PASS role revocation while waiting — new RPC denied the action and committed no effect.');
  }else{
   await second.wait('SECOND_DONE');second.finish();await second.closed();
   assert.equal(JSON.parse(second.result()).status,'executed');
   assert.equal(sync(`select count(*) from business_effects where id='${target}';`),'1');
   console.log('REPRODUCED previous stale-role authorization on isolated fixture.');
  }
 }finally{
  first.kill();second.kill();
  sync(`update public.staff set status='active' where user_id='${uid}';`);
 }
}
await roleRevocation(false);
sync(readFileSync(new URL('../supabase/migrations/20261218022843_munqidh_action_role_after_lock.sql',import.meta.url),'utf8'));
await roleRevocation(true);
