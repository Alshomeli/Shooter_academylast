import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const source=await readFile(new URL('../supabase/migrations/20261217234927_munqidh_audit_hardening.sql',import.meta.url),'utf8');
test('MUN-009 atomic commit, replay, authorization, rollback and legacy uncertainty',async()=>{
 const db=new PGlite();
 try {
 const user='00000000-0000-4000-8000-000000000001';
 const other='00000000-0000-4000-8000-000000000002';
 const coach='00000000-0000-4000-8000-000000000003';
 await db.exec(`
 create role anon; create role authenticated; create schema auth; create schema internal;
 grant usage on schema auth,internal to authenticated;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table staff(user_id uuid,role text,status text);
 insert into staff values ('${user}','manager','active'),('${other}','manager','active'),('${coach}','coach','active');
 create table ai_action_requests(id uuid primary key default gen_random_uuid(),user_id uuid,operation text,payload jsonb,status text default 'pending',result jsonb,expires_at timestamptz default now()+interval '10 minutes',executed_at timestamptz,execution_started_at timestamptz,error_code text);
 create table business_effects(id uuid,operation text);
 create function public.approve_registration_application(uuid) returns jsonb language sql as $$insert into public.business_effects values ($1,'approve') returning jsonb_build_object('id',$1)$$;
 create function public.review_registration_application(uuid,text,text) returns jsonb language sql as $$insert into public.business_effects values ($1,'review') returning jsonb_build_object('id',$1)$$;
 create function public.record_attendance_entry(text,date,text,text,text,text,text) returns jsonb language sql as $$select jsonb_build_object('id','synthetic','match_id',$7)$$;
 create function public.record_subscription_payment(text,numeric,text,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.publish_player_evaluation(uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.create_subscription_entry(text,text,date) returns jsonb language sql as $$select '{}'::jsonb$$;
 `);
 await db.exec(source.slice(source.indexOf('-- MUN-009:')));
 await db.exec(await readFile(new URL('../supabase/migrations/20261218022843_munqidh_action_role_after_lock.sql',import.meta.url),'utf8'));
 const make=async(owner=user,status='pending',payloadId=user)=> (await db.query("insert into ai_action_requests(user_id,operation,payload,status) values($1,'approve_registration',jsonb_build_object('applicationId',$2::text),$3) returning id",[owner,payloadId,status])).rows[0].id;
 const setActor=async(id)=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[id]);await db.exec('set role authenticated')};
 const run=async(id,confirm=true)=>(await db.query('select public.execute_ai_action_v2($1,$2) result',[id,confirm])).rows[0].result;
 const count=async()=>{await db.exec('reset role');return (await db.query('select count(*)::int n from business_effects')).rows[0].n};
 const a=await make();await setActor(other);await assert.rejects(run(a),/Action unavailable/);
 await setActor(user);await assert.rejects(run(a,false),/Confirmation required/);
 const first=await run(a);assert.equal(first.status,'executed');assert.deepEqual(await run(a),first);
 assert.equal(await count(),1);
 const b=await make();await db.exec("create function reject_finalize() returns trigger language plpgsql as $$begin raise exception 'test failure'; end$$; create trigger fail before update on ai_action_requests for each row execute function reject_finalize()");
 await setActor(user);await assert.rejects(run(b),/test failure/);assert.equal(await count(),1);
 assert.equal((await db.query('select status from ai_action_requests where id=$1',[b])).rows[0].status,'pending');
 await db.exec('drop trigger fail on ai_action_requests');
 await setActor(user);assert.equal((await run(b)).status,'executed');assert.equal(await count(),2);
 const legacy=await make(user,'executing',other), copy=await make(user,'pending',other);
 await setActor(user);assert.equal((await run(legacy)).error,'execution_outcome_uncertain');
 assert.equal((await run(copy)).error,'execution_outcome_uncertain');assert.equal(await count(),2);
 // Expired confirmations and changed staff access must never apply a business effect.
 const expired=await make();
 await db.query("update ai_action_requests set expires_at=now()-interval '1 second' where id=$1",[expired]);
 await setActor(user);
 const expiredResult=await run(expired);
 assert.equal(expiredResult.status,'expired');
 assert.equal(expiredResult.error,'action_expired');
 assert.equal(await count(),2);
 assert.equal((await db.query('select status from ai_action_requests where id=$1',[expired])).rows[0].status,'expired');

 const afterRevocation=await make();
 await db.query("update staff set status='inactive' where user_id=$1",[user]);
 await setActor(user);
 await assert.rejects(run(afterRevocation),/Active staff required/);
 await assert.rejects(run(a),/Active staff required/);
 assert.equal(await count(),2);
 assert.equal((await db.query('select status from ai_action_requests where id=$1',[afterRevocation])).rows[0].status,'pending');
 const denied=await make(coach);await setActor(coach);await assert.rejects(run(denied),/Insufficient role/);assert.equal(await count(),2);
 assert.equal((await db.query("select has_function_privilege('anon','public.execute_ai_action_v2(uuid,boolean)','execute') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
