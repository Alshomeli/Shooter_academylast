import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('Telegram training draft binds identity and current team at confirmation',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create schema internal;
   create table public.teams(id text primary key,name text,category_kind text,training_time text,training_days text[],status text);
   create table public.trainings(id text primary key,team_id text,title text,session_date date,duration_minutes int,objectives text,status text,row_version bigint);
   create table internal.fixture_identity(chat bigint,role text,staff_id text,user_id uuid);
   create table internal.fixture_assignments(staff_id text,team_id text);
   create function internal.telegram_identity(bigint) returns table(role text,staff_id text,user_id uuid)
   language sql as $$ select role,staff_id,user_id from internal.fixture_identity where chat=$1 $$;
   create function internal.coach_has_team(text,text) returns boolean language sql as $$
   select exists(select from internal.fixture_assignments where staff_id=$1 and team_id=$2) $$;
   insert into public.teams values('a','A','outfield','16:00',array['Sat'],'active'),('b','B','outfield','17:00',array['Sat'],'active');
   insert into internal.fixture_identity values(41,'coach','a1',gen_random_uuid()),(42,'coach','b1',gen_random_uuid()),(43,'manager','m',gen_random_uuid()),(44,'parent',null,gen_random_uuid());
   insert into internal.fixture_assignments values('a1','a'),('b1','b');
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261218022008_munqidh_telegram_training_plan.sql',import.meta.url),'utf8'));
  const call=async(chat,op,ref='',day=null,min=null,title='',goal='')=>{
   await db.exec('set role service_role');
   try{return (await db.query('select public.shooter_plan_v1($1,$2,$3,$4,$5,$6,$7) r',[chat,op,ref,day,min,title,goal])).rows[0].r;}
   finally{await db.exec('reset role')}
  };
  const a=(await call(41,'list')).teams;
  assert.deepEqual(a.map(x=>x.name),['A']);
  assert.equal((await call(43,'list')).teams.length,2);
  assert.equal((await call(44,'list')).error,'denied');
  const b=(await call(42,'list')).teams[0];
  assert.equal((await call(41,'dates',b.ref)).error,'denied');
  const day=(await call(41,'dates',a[0].ref)).today;
  const preview=await call(41,'preview',a[0].ref,day,60,'Passing','Skill practice');
  assert.ok(preview.token);
  assert.equal((await call(42,'save',preview.token)).error,'expired');
  await db.exec("delete from internal.fixture_assignments where staff_id='a1'");
  assert.equal((await call(41,'save',preview.token)).error,'denied');
  await db.exec("insert into internal.fixture_assignments values('a1','a')");
  assert.equal((await call(41,'save',preview.token)).saved,true);
  assert.equal((await call(41,'save',preview.token)).error,'expired');
  assert.equal((await call(41,'preview',a[0].ref,day,60,'Passing','Skill practice')).error,'duplicate');
  assert.equal((await db.query('select count(*)::int n from public.trainings')).rows[0].n,1);
  await db.exec("insert into internal.fixture_identity values(41,'coach','b1',gen_random_uuid())");
  assert.equal((await call(41,'list')).error,'denied');
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    await assert.rejects(db.query("select public.shooter_plan_v1(41,'list')"),{code:'42501'});
    await db.exec('reset role');
  }
 }finally{await db.close()}
});
