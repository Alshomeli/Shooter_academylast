import { stripTypeScriptTypes as strip } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
const reports = await readFile(new URL('../supabase/functions/telegram-reply/reports.ts',import.meta.url),'utf8');
const entry = await readFile(new URL('../supabase/functions/telegram-reply/index.ts',import.meta.url),'utf8');
const source = 'const {clean,shift,reportRequest,detailedReport,splitMessages}=(()=>{\n'+reports.replace(/^export /gm,'')+'\nreturn {clean,shift,reportRequest,detailedReport,splitMessages}})();\n'+entry.replace(/^import .*;\n/gm,'');
test('private approvals, training preview, model fallback and Telegram acknowledgements',async()=>{
let pushed=0, ack='',ai=true, draft='',latest,role='manager',handler,delivery=true;
const Deno={env:{get:k=>k==='TELEGRAM_WEBHOOK_SECRET'?'fakehook':'stub'},serve:f=>handler=f};
const mock=async (url,args)=>{
 const body=JSON.parse(args.body);
 if(url.includes('/shooter_alerts_v1')){
 if(body.p_op==='pending')return Response.json({reg:2,proof:1});
 if(body.p_op==='claim_v2')return Response.json({chat:'44',claim:'fake',reg:2,proof:1,newreg:2,newproof:1});
 ack=body.p_op;return Response.json({ok:true})}
 if(url.includes('generativelanguage.googleapis.com')){
   assert.ok(!JSON.stringify(body).includes('private'));
   return ai?Response.json({candidates:[{content:{parts:[{text:'3'}]}}]}):new Response('{}',{status:503});
 }
 if(url.includes('/shooter_plan_v1')){
 const meta={kind:'team',name:'private',today:'2026-12-13',days:['الإثنين'],recent:['private','التمرير والاستلام']};
 if(body.p_op==='list')return Response.json({teams:[{name:'private',ref:'a'.repeat(16)}]});
 if(body.p_op==='preview'){draft=body.p_title;return Response.json({...meta,token:'d'.repeat(36)})}
 if(body.p_op==='save'&&body.p_ref==='old')return Response.json({error:'expired'});
 if(body.p_op==='save')return Response.json({...meta,saved:true,day:meta.today,minutes:60,title:draft});
 return Response.json(meta);
 }
 if(url.includes('/telegram_identity'))return Response.json(role?[{role,user_id:'mock',staff_id:'staff'}]:[]);
 if(url.includes('/shooter_rollcall_v1'))return Response.json({error:'expired'});
 if(url.includes('api.telegram.org')){
  if(body.reply_markup)for(const b of body.reply_markup.inline_keyboard.flat())if(!b.url)assert.ok(Buffer.byteLength(b.callback_data)<=64);
  latest=body;if(body.chat_id==='44'){pushed++;if(!delivery)return Response.json({ok:false,error_code:429},{status:429});return Response.json({ok:true,result:{chat:{id:44,type:'private'}}})}return Response.json({ok:true});
 }
 throw Error('Unexpected request');
};
new Function('Deno','fetch',strip(source))(Deno,mock);
async function run(text,cb=false,other=false){
 latest=null; const m={chat:{type:'private',id:1},from:{id:1},text,message_id:10};
 const payload=cb?{callback_query:{message:m,from:{id:other?2:1},id:'x',data:'rc:'+text}}:{message:m};
 const r=await handler(new Request('https://test',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'fakehook'},body:JSON.stringify(payload)}));
 assert.equal(r.status,200);return latest;
}
role='manager';await run('الموافقات');assert.equal(latest.reply_markup.inline_keyboard.filter(k=>k[0].url).length,2);
role='coach';await run('/pending');assert.match(latest.text,/غير متاح/);
role='parent';await run('plan:save:fake',true);assert.match(latest.text,/غير متاح/);
role='coach';await run('إضافة حصة تدريبية');const click=async name=>{const key=latest.reply_markup.inline_keyboard.flat().find(k=>k.text.includes(name));assert.ok(key,name);await run(key.callback_data.slice(3),true)};
await click('private');await click('غدًا');await click('60 دقيقة');await click('اقتراح');assert.match(latest.text,/التنظيم الدفاعي/);await click('تغيير النوع');ai=false;await click('اقتراح');assert.match(latest.text,/اقتراح محلي/);await click('تأكيد إضافة');assert.match(latest.text,/أضيفت/);
await run('plan:save:old',true);assert.equal(latest.message_id,undefined);assert.match(latest.text,/استُخدم/);
await run('absent:old:0',true);assert.equal(latest.message_id,undefined);assert.match(latest.text,/استُخدم/);
const r=await handler(new Request('https://test',{method:'POST',headers:{'X-Shooter-Dispatch-Secret':'mock'},body:JSON.stringify({action:'flush_registration_notifications'})}));
assert.equal(r.status,200);assert.equal(pushed,1);assert.equal(ack,'ack');
delivery=false;
const failed=await handler(new Request('https://test',{method:'POST',headers:{'X-Shooter-Dispatch-Secret':'mock'},body:JSON.stringify({action:'flush_registration_notifications'})}));
assert.equal(failed.status,503);assert.equal(ack,'retry');

});
