import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
test("manager-only aggregate, expired unpaid only, distinct attendance, duplicate suppressed and API roles denied",async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
 CREATE TABLE public.staff(user_id uuid,role text,status text);
 CREATE TABLE public.players(id text,status text,archived_at timestamptz);
 CREATE TABLE public.attendance(player_id text,session_date text,status text);
 CREATE TABLE public.subscriptions(player_id text,status text,start_date text,end_date text,amount numeric);
 GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
 INSERT INTO public.staff VALUES
 ('00000000-0000-0000-0000-000000000001','manager','active'),
 ('00000000-0000-0000-0000-000000000002','coach','active'),
 ('00000000-0000-0000-0000-000000000003','manager','inactive');
 INSERT INTO public.players VALUES ('a','active',null),('b','active',now()),('c','inactive',null);
 INSERT INTO public.attendance VALUES
 ('a',(now() AT TIME ZONE 'Asia/Bahrain')::date::text,'present'),
 ('a',(now() AT TIME ZONE 'Asia/Bahrain')::date::text,'late'),
 ('b',(now() AT TIME ZONE 'Asia/Bahrain')::date::text,'present');
 INSERT INTO public.subscriptions VALUES
 ('a','unpaid','2020-01-01','2021-01-01',25),
 ('a','paid','2020-01-01','2021-01-01',100),
 ('a','unpaid','2020-01-01','2099-01-01',100),
 ('a','unpaid','2020-01-01','',100),
 ('b','unpaid','2020-01-01','2021-01-01',100),
 ('c','unpaid','2020-01-01','2021-01-01',100);
 `);
 await db.exec(await readFile(new URL("../scripts/whatsapp-qa/test-only.sql",import.meta.url),"utf8"));
 const call=async(id,msg,cmd="overview")=>(await db.query("select public.shooter_whatsapp_manager_qa_claim($1,$2,$3) result",[`00000000-0000-0000-0000-00000000000${id}`,msg,cmd])).rows[0].result;
 for(const role of ["anon","authenticated"]){
  await db.exec("set role "+role);
  await assert.rejects(call(1,"wamid.case"));
  await assert.rejects(db.query("select * from public.shooter_whatsapp_qa_receipts"));
  await db.exec("reset role");
 }
 await db.exec("set role service_role");
 assert.deepEqual(await call(2,"wamid.case"),{status:"ignored"});
 assert.deepEqual(await call(3,"wamid.case"),{status:"ignored"});
 const result=await call(1,"wamid.case");
 assert.equal(result.status,"ready");
 assert.equal(result.present,1);
 assert.equal(result.overdue_count,1);
 assert.equal(result.overdue_amount,25);
 assert.deepEqual(await call(1,"wamid.case"),{status:"ignored"});
 assert.deepEqual(await call(1,"wamid.write","activate"),{status:"ignored"});
 await db.exec("reset role");
 await db.exec("update public.staff set status='inactive' where role='manager'");
 await db.exec("set role service_role");
 assert.deepEqual(await call(1,"wamid.revoked"),{status:"ignored"});
 }finally{await db.close();}
});
