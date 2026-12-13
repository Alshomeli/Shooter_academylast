// Node 24. PostgreSQL, provider and Telegram are isolated doubles.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const db=new PGlite();
const actor='11111111-1111-1111-1111-111111111111';
await db.exec(`
create role anon;create role authenticated;create role service_role;
create schema internal;create schema cron;
create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;
create function internal.telegram_identity(bigint) returns table(user_id uuid,role text) language sql as
$$ select '${actor}'::uuid,case when $1=1 then 'manager' else 'coach' end $$;
create table teams(id text,name text,status text,coach_id text);
create table staff(id text,name text,status text);
create table players(id text,name text,team_id text,status text,archived_at timestamp,birth_date date);
create table trainings(id text,team_id text,status text,session_date date,created_at timestamp);
create table attendance(training_id text,player_id text,status text);
create table subscriptions(status text,amount numeric,end_date date,paid_at timestamp);
create table player_evaluations(id int,team_id text,player_id text,coach_id text,status text,evaluation_date date,published_at timestamptz,technical_score int,tactical_score int,physical_score int,mental_score int,discipline_score int);
create table registration_applications(status text);
create table payment_proofs(status text);
insert into players values('1','SECRET','t','active',null,null);
`);
await db.exec(read('supabase/migrations/20261213170000_shooter_manager_insight.sql'));
await db.exec(read('supabase/migrations/20261213174500_munqidh_voice_agent.sql'));
const rpc=async b=>(await db.query('select public.munqidh_v1($1,$2,$3,$4,$5,$6) z',[b.p_chat,b.p_actor,b.p_op,b.p_message,b.p_token??null,b.p_turn?JSON.stringify(b.p_turn):null])).rows[0].z;
assert.equal((await rpc({p_chat:2,p_actor:actor,p_op:'start',p_message:1})).error,'denied');
const src=read('supabase/functions/telegram-reply/index.ts');
const reports=read('supabase/functions/telegram-reply/reports.ts');
const source='const {clean,shift,reportRequest,detailedReport,splitMessages}=(()=>{\n'+reports.replace(/^export /gm,'')+'\nreturn {clean,shift,reportRequest,detailedReport,splitMessages}})();\n'+src.replace(/^import .*;\n/gm,'');
let transcript='كيف حال الفريق؟',provider='ok',countCalls=0;
let handler,reply,spoken,voices=0,context,fail=false;
const deno={env:{get:k=>k.endsWith('_MODEL')?undefined:'stub'},serve:f=>handler=f};
async function mock(url,args){
 if(url.includes('/getFile?'))return Response.json({ok:true,result:{file_path:'test.oga'}});
 if(url.includes('/file/bot'))return new Response('sample');

 if(url.endsWith('/sendVoice')){assert.equal(args.body.get('voice').type,'audio/mpeg');voices++;return Response.json({ok:true})}
 const b=JSON.parse(args.body);
 if(url.endsWith('/telegram_identity'))return Response.json([{role:'manager',user_id:actor}]);
 if(url.endsWith('/munqidh_player_counts_v1')){
  countCalls++;
  return Response.json((await db.query('select public.munqidh_player_counts_v1($1,$2) z',[b.p_chat,b.p_actor])).rows[0].z);
 }
 if(url.endsWith('/munqidh_v1'))return Response.json(await rpc(b));
 if(url.endsWith('/interactions')){
  spoken=b.input[0].content[0].text;
  assert.equal(b.store,false);
  if(fail)return new Response('',{status:403});
  return Response.json({status:'completed',steps:[{type:'model_output',content:[{type:'audio',data:'AAAAAA=='}]}]});
 }
 if(url.includes('generativelanguage.googleapis.com')){
  const part=b.contents[0].parts[0];
  if(!part.inline_data){
   context=JSON.parse(part.text);
   if(provider==='fail')return new Response('{}',{status:503});
  }
  const text=part.inline_data?transcript:provider==='clarify'?'هل تريد تفاصيل إضافية؟':'الجواب الكامل بنفس الكلمات.';
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text}]}}]});
 }
 if(url.endsWith('/sendMessage')){reply=b.text;return Response.json({ok:true})}
 throw Error('Unexpected request');
}
class TestEncoder { encodeBuffer(){return new Uint8Array([1,2])} flush(){return new Uint8Array()} }
Function('Deno','fetch','Mp3Encoder',stripTypeScriptTypes(source))(deno,mock,TestEncoder);
async function run(id,text){
 const message={chat:{type:'private',id:1},from:{id:1},message_id:id,...(text?{text}:{voice:{file_id:'v'}})};
 const res=await handler(new Request('https://test',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'stub'},body:JSON.stringify({message})}));
 assert.equal(res.status,200);
}
await run(1,'/agent');assert.match(reply,/forget/);
await run(2);assert.equal(voices,1);assert.equal(spoken,reply);assert.equal(context.facts.activePlayers,1);assert.ok(!JSON.stringify(context).includes('SECRET'));
await run(2);assert.equal(voices,1);
await run(3,'وماذا بعد؟');assert.equal(context.history.length,1);
await run(4,'/text');await run(5,'هل من اقتراح؟');assert.equal(voices,2);
await run(6,'/voice');fail=true;await run(7,'ماذا بعد؟');assert.match(reply,/تعذّر تشغيل الصوت/);
await run(8,'/forget');assert.equal((await db.query('select * from internal.munqidh_sessions')).rows.length,0);
await db.exec(read('supabase/migrations/20261213183500_munqidh_player_counts_v1.sql'));
await db.exec("insert into players values('2','X','t','inactive',null,null),('3','Y','t','active',now(),null)");
const denied=await db.query('select public.munqidh_player_counts_v1(2,$1) z',[actor]);
assert.equal(denied.rows[0].z.error,'denied');
fail=false;provider='fail';
await run(9,'/agent');
transcript='كم عدد اللاعبين المسجلين في الأكاديمية؟';
await run(10);assert.match(reply,/هو 2/);assert.equal(spoken,reply);
await run(11,'نعم');assert.match(reply,/هو 2/);
transcript='نعم.';
await run(12);assert.equal(countCalls,3);
await run(13,'كم عدد اللاعبين في فريق 2016؟');assert.equal(countCalls,3);
assert.match(reply,/تعذر الاتصال/);
provider='ok';await run(14,'نعم');assert.equal(context.question,'كم عدد اللاعبين في فريق 2016؟');
provider='clarify';await run(15,'حدثني عن وضع الأداء');assert.match(reply,/تفاصيل/);
provider='ok';await run(16,'نعم');assert.match(context.question,/آخر رد/);
await run(17,'اعتمد تسجيل اللاعب');await run(18,'نعم');assert.match(reply,/لم أنفذ/);
await run(19,'/agent');await run(20,'نعم');assert.match(reply,/ما عندي/);
await run(21,'لا');assert.match(reply,/توقفت/);
await run(22,'/forget');
await run(23,'كم عدد اللاعبين المسجلين؟');assert.equal(countCalls,4);
// Follow-up regressions: local report re-query, no private rows in model context.
await run(24,'/agent');
await run(25,'كم عدد اللاعبين المسجلين؟');
const beforeReplay=countCalls;
await run(26,'كمل');assert.equal(countCalls,beforeReplay+1);
await run(27,'اقرأ آخر تقرير');assert.equal(countCalls,beforeReplay+2);
assert.equal(spoken,reply);
await run(28,'اعتمد تسجيل اللاعب');
await run(29,'تابع');assert.match(reply,/لم أنفذ/);
await run(30,'/agent');
await run(31,'عطني التفاصيل');assert.match(reply,/لا يوجد/);
await run(32,'كيف حال الفريق؟');
await run(33,'واصل');assert.equal(context.question,'تابع شرح الإجابة السابقة للقراءة فقط ومن دون تنفيذ أي إجراء.');
await run(34,'/forget');
await db.close();
