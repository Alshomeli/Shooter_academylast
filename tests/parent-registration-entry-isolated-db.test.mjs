import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

test('linked parents add children on their own account; duplicate logins never create an application', async()=>{
 const db=new PGlite();
 const original='10000000-0000-4000-8000-000000000001';
 const other='10000000-0000-4000-8000-000000000002';
 const newFamily='10000000-0000-4000-8000-000000000003';
 const identify=(u)=>db.query("select set_config('test.user_id',$1,false)",[u]);
 const ins=(id,u,cpr,type='new_application')=>db.query("insert into public.registration_applications values($1,$2,$3,$4,'draft')",[id,u,cpr,type]);
 const blocked=(p)=>assert.rejects(p,{code:'P0001',message:'REGISTRATION_USE_PARENT_PORTAL'});
 try {
  await db.exec(`
    create schema auth; create schema internal;
    create role anon; create role authenticated; create role service_role;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
    create table public.parents (id text primary key, user_id uuid, national_id text, status text, phone text);
    create table public.players (id text primary key,parent_id text, archived_at timestamptz);
    create table public.registration_applications(id text primary key,applicant_user_id uuid,parent_national_id text,registration_type text,status text);
    insert into public.parents values('p1','${original}','123456789','active','5551234');
    insert into public.players values('first-kid','p1',null);
    insert into public.registration_applications values('old-draft','${other}','123456789','new_application','draft');
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261217200000_guard_existing_parent_registration_entry.sql',import.meta.url),'utf8'));
  await identify(other);
  await blocked(ins('outside',other,'١٢٣-٤٥٦ ٧٨٩'));
  assert.equal((await db.query("select count(*)::int as n from public.registration_applications where id='outside'")).rows[0].n,0);
  await blocked(db.query("update public.registration_applications set status='pending' where id='old-draft'"));
  await identify(original);
  await blocked(ins('wrong-mode',original,'123456789','initial_onboarding'));
  await ins('inside',original,'123456789');
  await db.query("update public.registration_applications set status='pending' where id='inside'");
  await identify(newFamily);
  await ins('first-family',newFamily,'123456780','initial_onboarding');
  await blocked(db.query("update public.registration_applications set parent_national_id='123456789' where id='first-family'"));
  assert.equal((await db.query("select count(*)::int as n from public.players")).rows[0].n,1);
  assert.equal((await db.query("select user_id from public.parents where id='p1'")).rows[0].user_id,original);
  assert.equal((await db.query("select has_function_privilege('authenticated','internal.guard_existing_parent_registration_entry()','execute') as allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
