// Run with Node 24 and @electric-sql/pglite in a disposable test environment.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const src=read('supabase/functions/telegram-reply/index.ts');
const fragment=src.slice(src.indexOf('// Smart manager:'),src.indexOf('async function handleManagerCommand'));
const {smartIntent,smartReply}=Function(stripTypeScriptTypes(fragment)+';return {smartIntent,smartReply}')();
for(const [q,t] of [
 ['من اللاعبون الذين غابوا ثلاث حصص متتالية؟','absence'],
 ['كم إجمالي الاشتراكات المتأخرة؟','arrears'],
 ['من المدربين الذين لم ينجزوا التقييمات؟','reviews'],
 ['اقترح خطة تدريبية لفئة 2016 بناءً على آخر التقييمات.','plan'],
 ['أعطني ملخص أداء الأكاديمية هذا الشهر.','month'],
 ['اعتمد الاشتراكات المتأخرة','blocked'],['من غاب ٤ حصص متتالية؟','help']
])assert.equal(smartIntent(q)?.topic,t);
assert.equal(smartIntent('خطة تدريبية لفئة ٢٠١٦').year,2016);
assert.equal(smartIntent('تقرير اليوم'),null);
const db=new PGlite();
const actor='11111111-1111-1111-1111-111111111111';
await db.exec(`
set time zone 'Asia/Bahrain';
create role anon; create role authenticated; create role service_role;
create schema internal;
create function internal.telegram_identity(bigint) returns table(user_id uuid,role text) language sql as
$$ select '${actor}'::uuid,case when $1=1 then 'manager' else 'coach' end $$;
create table teams(id text primary key,name text,status text,coach_id text);
create table staff(id text,name text,status text);
create table players(id text,name text,team_id text,status text,archived_at timestamp,birth_date date);
create table trainings(id text,team_id text,status text,session_date date,created_at timestamp);
create table attendance(training_id text,player_id text,status text);
create table subscriptions(status text,amount numeric,end_date date,paid_at timestamp);
create table player_evaluations(id int,team_id text,player_id text,coach_id text,status text,evaluation_date date,published_at timestamptz,technical_score int,tactical_score int,physical_score int,mental_score int,discipline_score int);
insert into teams values('t','Team','active','c');
insert into staff values('c','Coach','active');
insert into players values('p','Player','t','active',null,'2016-05-01');
insert into trainings select i::text,'t','completed',current_date,now()-i*interval '1 hour' from generate_series(1,4) i;
insert into trainings values('5','t','cancelled',current_date,now());
insert into attendance values('1','p','absent'),('2','p','absent'),('4','p','absent');
insert into subscriptions values('unpaid',12.345,current_date-1,null),('cancelled',5,current_date-2,null),('unpaid',5,current_date,null);
`);
await db.exec(read('supabase/migrations/20261213170000_shooter_manager_insight.sql'));
const ask=async(t,c=1,a=actor)=>(await db.query('select public.shooter_manager_insight_v1($1,$2,$3,2016) z',[c,a,t])).rows[0].z;
assert.equal((await ask('arrears',2)).error,'denied');
assert.equal((await ask('arrears',1,null)).error,'denied');
assert.equal((await ask('arrears')).amount,12.345);
assert.equal((await ask('absence')).total,0);
await db.exec("insert into attendance values('3','p','excused')");
assert.equal((await ask('absence')).total,0);
await db.exec("update attendance set status='absent' where training_id='3'");
assert.equal((await ask('absence')).total,1);
assert.equal((await ask('month')).completed,4);
assert.equal((await ask('month')).cancelled,1);
assert.equal((await ask('plan')).total,0);
await db.exec("insert into player_evaluations values(1,'t','p','c','draft',current_date,null,4,4,4,4,4)");
assert.equal((await ask('reviews')).total,1);
assert.equal((await ask('plan')).total,0);
await db.exec("insert into player_evaluations values(2,'t','p','c','published',current_date-1,now(),1,5,5,5,5),(3,'t','p','c','published',current_date,now(),5,1,5,5,5)");
assert.equal((await ask('reviews')).total,0);
assert.match(smartReply('plan',await ask('plan'),2016),/التمركز/);
assert.equal((await ask('month')).rated,1);
await db.close();

const reports=read('supabase/functions/telegram-reply/reports.ts');
const source='const {clean,shift,reportRequest,detailedReport,splitMessages}=(()=>{\n'+reports.replace(/^export /gm,'')+'\nreturn {clean,shift,reportRequest,detailedReport,splitMessages}})();\n'+src.replace(/^import .*;\n/gm,'');
let handler,role='manager',reply,calls=0,voices=0;
const deno={env:{get:()=> 'stub'},serve:f=>handler=f};
async function mock(url,args){
 if(url.includes('/getFile?')){voices++;return Response.json({ok:true,result:{file_path:'test.oga'}})}
 if(url.includes('/file/bot'))return new Response('sample');
 if(url.includes('generativelanguage.googleapis.com'))return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'كم إجمالي الاشتراكات المتأخرة؟'}]}}]});
 const b=JSON.parse(args.body);
 if(url.endsWith('/telegram_identity'))return Response.json([{role,user_id:actor}]);
 if(url.endsWith('/shooter_manager_insight_v1')){
  calls++;assert.equal(b.p_actor,actor);assert.equal(b.p_chat,1);assert.equal(b.p_topic,'arrears');
  return Response.json({amount:12.345,total:1});
 }
 if(url.endsWith('/sendMessage')){reply=b.text;return Response.json({ok:true})}
 throw Error('Unexpected request');
}
Function('Deno','fetch',stripTypeScriptTypes(source))(deno,mock);
async function run(input){
 reply='';
 const message={chat:{type:'private',id:1},from:{id:1},message_id:11,...input};
 const res=await handler(new Request('https://test',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'stub'},body:JSON.stringify({message})}));
 assert.equal(res.status,200);
}
const voice={voice:{file_id:'test'}};
await run(voice);assert.match(reply,/12\.345/);
await run({text:'كم إجمالي الاشتراكات المتأخرة؟'});assert.match(reply,/12\.345/);
await run({text:'اعتمد الاشتراكات المتأخرة'});assert.match(reply,/لم أنفذ/);
await run({...voice,chat:{type:'group',id:1}});
for(role of ['parent','coach','accountant','receptionist'])await run(voice);
assert.equal(calls,2);assert.equal(voices,1);
