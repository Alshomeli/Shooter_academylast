import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const source=await readFile(new URL('../supabase/migrations/20261217234927_munqidh_audit_hardening.sql',import.meta.url),'utf8');
test('MUN-006/007 session scope constrains direct and RPC attendance; Telegram updates natural key',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role; create schema auth; create schema internal;
 grant usage on schema auth,internal to authenticated,service_role;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table players(id text primary key,team_id text,status text);
 create table teams(id text primary key,coach_id text,status text);
 create table trainings(id text primary key,team_id text,session_date date);
 create table matches(id text primary key,team_id text,match_date date);
 create table attendance(id text primary key,player_id text,session_date date,session_type text,status text,notes text,training_id text,match_id text,row_version bigint default 0);
 create unique index attendance_natural on attendance(player_id,session_date,session_type,coalesce(training_id,''),coalesce(match_id,''));
 create function internal.current_staff_id() returns text language sql stable as $$select case auth.uid()::text when '00000000-0000-4000-8000-000000000001' then 'coach' when '00000000-0000-4000-8000-000000000002' then 'assistant' else 'manager' end$$;
 create function internal.current_user_role() returns text language sql stable as $$select case when internal.current_staff_id()='manager' then 'manager' else 'coach' end$$;
 create function internal.has_role(text[]) returns boolean language sql stable as $$select internal.current_user_role()=any($1)$$;
 create function internal.coach_has_player(text,text) returns boolean language sql stable as $$select $1 in ('coach','assistant') and $2='p1'$$;
 create function internal.coach_has_team(text,text) returns boolean language sql stable as $$select $1 in ('coach','assistant') and $2='t1'$$;
 create function internal.telegram_identity(bigint) returns table(staff_id text,role text) language sql as $$select 'coach'::text,'coach'::text where $1=42$$;
 insert into players values('p1','t1','active');
 insert into teams values('t1','coach','active'),('t2','other','active');
 insert into trainings values('a','t1',(now() at time zone 'Asia/Bahrain')::date),('b','t2',(now() at time zone 'Asia/Bahrain')::date);
 insert into attendance values('website','p1',(now() at time zone 'Asia/Bahrain')::date,'training','present','website note','a',null,0),('outside','p1',(now() at time zone 'Asia/Bahrain')::date,'training','present',null,'b',null,0);
 alter table attendance enable row level security; grant select,insert,update on attendance to authenticated;
 create policy baseline on attendance for all to authenticated using(true) with check(true);
 `);
 await db.exec(source.slice(source.indexOf('-- MUN-006:'),source.indexOf('-- MUN-009:')));
 await db.exec("grant execute on function internal.record_attendance_entry_impl(text,date,text,text,text,text,text) to authenticated;");
 for(const uid of ['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002']){
  await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[uid]);await db.exec('set role authenticated');
  assert.equal((await db.query("update attendance set status='absent' where id='outside' returning id")).rows.length,0);
  assert.equal((await db.query("update attendance set status='excused' where id='website' returning id")).rows.length,1);
  await assert.rejects(db.query("select internal.record_attendance_entry_impl('p1',(now() at time zone 'Asia/Bahrain')::date,'training','present',null,'b',null)"),/own assigned session/);
 }
 await db.exec('reset role;set role service_role');
 assert.equal((await db.query("select public.telegram_set_training_attendance(42,'a','p1','absent') result")).rows[0].result,true);
 await db.exec('reset role');
 const result=(await db.query("select id,status,notes from attendance where training_id='a'")).rows;
 assert.deepEqual(result,[{id:'website',status:'absent',notes:'website note'}]);
 }finally{await db.close();}
});
