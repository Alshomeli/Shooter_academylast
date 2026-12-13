import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import * as nodeModule from 'node:module';
import { webcrypto } from 'node:crypto';
const reports = await readFile(new URL('../supabase/functions/telegram-reply/reports.ts',import.meta.url),'utf8');
const entry = await readFile(new URL('../supabase/functions/telegram-reply/index.ts',import.meta.url),'utf8');
const source = 'const {clean,shift,reportRequest,detailedReport,splitMessages}=(()=>{\n'+reports.replace(/^export /gm,'')+'\nreturn {clean,shift,reportRequest,detailedReport,splitMessages}})();\n'+entry.replace(/^import .*;\n/gm,'');
const typescript = (await import('typescript')).default;
const js = typescript
 ? typescript.transpileModule(source,{compilerOptions:{target:99,module:0,isolatedModules:true}}).outputText
 : nodeModule.stripTypeScriptTypes(source);
function runtime(identityRole){
 let handler;const calls=[];
 const env={TELEGRAM_BOT_TOKEN:'test-token',TELEGRAM_WEBHOOK_SECRET:'test-secret',TELEGRAM_MANAGER_CHAT_IDS:'42',SUPABASE_URL:'https://example.test',SUPABASE_SERVICE_ROLE_KEY:'test-key'};
 const fetch=async(url,options={})=>{
  calls.push({url:String(url),options});const u=new URL(String(url));
  if(u.host==='api.telegram.org')return Response.json({ok:true});
  const table=u.pathname.split('/').at(-1);
  if(table==='shooter_digest_v1')return Response.json({role:identityRole,day:'2026-12-13',rows:[]});
  const rows=table==='telegram_identity' && identityRole ? [{role:identityRole,user_id:'parent-user'}] : table==='matches'?[{id:'m',opponent:'المحرق',match_date:'2026-09-30',result:'scheduled'}]:[];
  return Response.json(rows,{headers:{'content-range':`0-0/${rows.length}`}});
 };
 const denoLike={env:{get:k=>env[k]},serve:fn=>{handler=fn;}};// edge runtime provides `serve` as a global
 new Function('Deno','fetch','crypto','serve',js)(denoLike,fetch,webcrypto,denoLike.serve);
 const request=(chat=42,secret='test-secret',type='private',text='تفاصيل اليوم')=>new Request('https://example.test/function',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret},body:JSON.stringify({message:{chat:{id:chat,type},from:{id:chat},text}})});
 return {calls,request,run:req=>handler(req)};
}
test('wrong webhook secret cannot query records or send reports',async()=>{
 const r=runtime();assert.equal((await r.run(r.request(42,'wrong'))).status,401);assert.equal(r.calls.length,0);
});
test('an unapproved chat cannot read the database',async()=>{
 const r=runtime();await r.run(r.request(99));const dbReads=r.calls.filter(c=>c.url.includes('/rest/v1/') && (c.options.method||'GET')==='GET');assert.equal(dbReads.length,0);assert.ok(r.calls.some(c=>c.url.includes('api.telegram.org')));
});
test('groups cannot retrieve manager details',async()=>{
 const r=runtime();await r.run(r.request(42,'test-secret','group'));const writes=r.calls.filter(c=>c.url.includes('/rest/v1/') && ['PATCH','DELETE','PUT'].includes(c.options.method));assert.equal(writes.length,0);
});
test('authorized private report includes matches and uses read-only REST',async()=>{
 const r=runtime('manager');assert.equal((await r.run(r.request())).status,200);
 const reads=r.calls.filter(c=>c.url.includes('/rest/v1/'));assert.ok(reads.some(c=>c.url.includes('/matches?')));assert.ok(reads.filter(c=>(c.options.method||'GET')==='GET').some(c=>c.url.includes('/matches?')));
 const output=r.calls.filter(c=>c.url.includes('sendMessage')).map(c=>JSON.parse(c.options.body).text).join('\n');assert.match(output,/المحرق/);
});
test('unsupported write requests do not read or mutate the database',async()=>{
 const r=runtime('manager');await r.run(r.request(42,'test-secret','private','احذف المباراة اليوم'));const writes=r.calls.filter(c=>c.url.includes('/rest/v1/') && ['PATCH','DELETE','PUT'].includes(c.options.method));assert.equal(writes.length,0);
});

test('linked parent cannot reach manager reports or administrative data',async()=>{
 const r=runtime('parent');await r.run(r.request(99,'test-secret','private','تفاصيل اليوم'));
 const reads=r.calls.filter(c=>c.url.includes('/rest/v1/') && (c.options.method||'GET')==='GET');
 assert.equal(reads.length,0);
 assert.equal(r.calls.filter(c=>c.url.includes('/rpc/')).length,1);
 const output=r.calls.filter(c=>c.url.includes('sendMessage')).map(c=>JSON.parse(c.options.body).text).join(' ');
 assert.match(output,/بوابة ولي الأمر/);
});

test('an allowlisted chat must still have a current manager link',async()=>{
 const r=runtime();await r.run(r.request());
 assert.equal(r.calls.filter(c=>c.url.includes('/rest/v1/')&&!c.url.includes('/rpc/telegram_identity')).length,0);
});
test('forged sender cannot reach any platform RPC',async()=>{
 const r=runtime('manager');const req=r.request();
 const payload=await req.json();payload.message.from.id=999;
 await r.run(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(payload)}));
 assert.equal(r.calls.length,0);
});

test('all five roles have the same scope for text, slash commands and old buttons',async()=>{
 const topics={summary:'ملخص اليوم',stats:'حضور اليوم',subscriptions:'اشتراكات اليوم',payments:'المدفوعات اليوم',trainings:'تدريبات اليوم',ratings:'تقييمات اللاعبين',rated:'تقييمات اليوم'};
 const all=Object.keys(topics);
 for(const [role,allowed] of Object.entries({manager:all,parent:all,coach:['summary','stats','trainings','ratings','rated'],accountant:['summary','subscriptions','payments'],receptionist:['summary','stats']})){
  const r=runtime(role);
  await r.run(r.request(42,'test-secret','private','مساعدة'));
  const menu=JSON.parse(r.calls.at(-1).options.body).reply_markup.inline_keyboard.flat().map(b=>b.callback_data);
  assert.equal(menu.includes('rc:sessions'),['manager','coach','receptionist'].includes(role));
  for(const [key,ar] of Object.entries(topics)){
   const ok=allowed.includes(key);
   assert.equal(menu.includes('rc:d:'+key),ok);
   for(const input of [ar,'/'+key,null]){
    const req=r.request(42,'test-secret','private',input);
    const action=input?req:new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({callback_query:{id:'query',from:{id:42},message:{chat:{id:42,type:'private'},message_id:2},data:'rc:d:'+key}})});
    r.calls.length=0;await r.run(action);
    const calls=r.calls.filter(c=>c.url.endsWith('/rpc/shooter_digest_v1'));
    assert.equal(calls.length,Number(ok),role+' '+key);
    if(ok)assert.equal(JSON.parse(calls[0].options.body).p_topic,key);
   }
  }
 }
});
