import test from 'node:test';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';

const compiled = slug => stripTypeScriptTypes(
 readFileSync(new URL('../supabase/functions/'+slug+'/index.ts',import.meta.url),'utf8').replace(/^import .*;\n/gm,'')
);
test('Gemini 400, 429 and 504 use authorized local totals without sending another request during cooldown',async()=>{
 let handler,calls=0,role='manager';
 const deno={env:{get:()=> 'stub'},serve:f=>handler=f};
 const rows={players:[{id:'a',status:'active'},{id:'b',status:'inactive'}],
  subscriptions:[['a','2020-01-01'],['a','2099-01-01'],['b','2020-01-01']].map(([player_id,start_date])=>({player_id,start_date,status:'unpaid',amount:23}))};
 const createClient=()=>({auth:{getUser:async()=>({data:{user:{id:'test'}}})},from:t=>({select:()=>t==='staff'?
  {eq:()=>({maybeSingle:async()=>({data:{role,status:'active'}})})}:{data:rows[t]??[],is:(column,value)=>{assert.equal(column,'archived_at');assert.equal(value,null);return {data:rows[t]??[]}}}})});
 const mock=async(_,opts)=>{assert.ok(opts.signal);return Response.json({error:{message:'invalid API key fixture'}},{status:[400,504,429][calls++]})};
 Function('Deno','fetch','createClient',compiled('ai-management-assistant'))(deno,mock,createClient);
 const ask=question=>handler(new Request('https://test',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({persona:'financial',question,lang:'en'})}));
 const due=await (await ask('amount due today')).json();
 assert.match(due.reply,/active players: 1.*23.000.*statuses: 3/);
 assert.equal(calls,0);
 for(const reason of ['gemini_rejected','gemini_unavailable','gemini_rate_limited','gemini_cooldown']){
  const r=await ask('Assess the revenue trend');
  assert.equal(r.status,200);
  const data=await r.json();
  assert.equal(data.provider,'local');
  assert.doesNotMatch(JSON.stringify(data),/invalid API key fixture/);
  assert.equal(data.fallbackReason,reason);
  assert.match(data.reply,/Currently due for active players: 1, BHD 23/);
 }
 assert.equal(calls,3);
 const attempts=[];
 const unavailable=async(url)=>{
   attempts.push(url);
   if(attempts.length===1)return Response.json({error:{message:'model is no longer available'}},{status:400});
   return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'ok'}]}}]});
 };
 Function('Deno','fetch','createClient',compiled('ai-management-assistant'))(deno,unavailable,createClient);
 const alternate=await (await ask('Assess the revenue trend')).json();
 assert.equal(alternate.provider,'gemini');
 assert.equal(alternate.model,'gemini-3.5-flash-lite');
 assert.equal(attempts.length,2);
 assert.notEqual(attempts[0],attempts[1]);
 role='coach';
 assert.equal((await ask('amount due today')).status,403);
});

test('voice and conversation back off independently on rate limits',async()=>{
 let calls=0;
 const deno={env:{get:()=> 'stub'},serve:()=>{}};
 const mock=async()=>{calls++;return new Response('{}',{status:429})};
 const tools=Function('Deno','fetch',compiled('telegram-reply')+'; return {geminiSpeech,geminiText}')(deno,mock);
 for(let i=0;i<2;i++) assert.equal(await tools.geminiSpeech('sample'),null);
 assert.equal(calls,1);
 for(let i=0;i<2;i++) assert.equal(await tools.geminiText('rules','sample'),null);
 assert.equal(calls,2);
});
