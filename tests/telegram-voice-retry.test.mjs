import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const src=read('supabase/functions/telegram-reply/index.ts');
const actor='11111111-1111-1111-1111-111111111111';
const reports=read('supabase/functions/telegram-reply/reports.ts');
const source='const {clean,shift,reportRequest,detailedReport,splitMessages}=(()=>{\n'+reports.replace(/^export /gm,'')+'\nreturn {clean,shift,reportRequest,detailedReport,splitMessages}})();\n'+src.replace(/^import .*;\n/gm,'');
let handler,attempts=[],messages=[],status=400,alternate=0,files=0;
let simulated='',authorized=false,checks=0;
const deno={env:{get:k=>k==='GEMINI_VOICE_MODEL'?undefined:k==='OPENAI_API_KEY'? ' OPENAI_API_KEY="Bearer stub" ':'stub'},serve:f=>handler=f};
const bytes=process.env.TEST_OGG?readFileSync(process.env.TEST_OGG):Buffer.from('OggSfixture');
async function mock(url,args){
 if(args?.method==='GET'&&url.includes('/models/')){
  checks++;
  if(url.includes('api.openai.com'))assert.equal(args.headers.Authorization,'Bearer stub');
  return Response.json({id:'ignore private model metadata'});
 }
 if(url.endsWith('/shooter_alerts_v1'))return Response.json({ok:authorized});
 if(url.includes('/getFile?')){files++;return Response.json({ok:true,result:{file_path:'voice/file.oga'}})}
 if(url.includes('/file/bot'))return new Response(bytes,{headers:{'content-type':'application/octet-stream'}});
 if(url.endsWith('/audio/transcriptions')){
  const file=args.body.get('file');
  attempts.push([args.body.get('model'),file.name,file.type,Buffer.from(await file.arrayBuffer()).equals(bytes)]);
  if(status&&args.body.get('model')!=='whisper-1')return new Response('{}',{status});
  return Response.json({text:'كم إجمالي الاشتراكات المتأخرة؟'});
 }
 const b=JSON.parse(args.body);
 if(url.includes('generativelanguage.googleapis.com')){
  alternate++;
  if(simulated&&url.includes('gemini-3.5-flash-lite')){
   if(simulated==='timeout') throw new DOMException('timeout','TimeoutError');
   return new Response('',{status:Number(simulated)});
  }
  const input=b.contents[0].parts[0].inline_data;
  assert.equal(input.mime_type,'audio/ogg');assert.deepEqual(Buffer.from(input.data,'base64'),bytes);
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'كم إجمالي الاشتراكات المتأخرة؟'}]}}]});
 }
 if(url.endsWith('/telegram_identity'))return Response.json([{role:'manager',user_id:actor}]);
 if(url.endsWith('/munqidh_v1'))return Response.json({active:false});
 if(url.endsWith('/shooter_manager_insight_v1'))return Response.json({amount:12.345,total:1});
 if(url.endsWith('/sendMessage')){messages.push(b.text);return Response.json({ok:true})}
 throw Error('Unexpected request');
}
Function('Deno','fetch',stripTypeScriptTypes(source))(deno,mock);
const base={chat:{type:'private',id:1},from:{id:1},message_id:11};
const voice={...base,voice:{file_id:'v'}};
async function run(input){
 messages=[];
 const res=await handler(new Request('https://test',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'stub'},body:JSON.stringify({message:{...base,...input}})}));
 assert.equal(res.status,200);
}
await run(voice);assert.match(messages.at(-1),/12\.345/);
assert.deepEqual(attempts,[['gpt-4o-mini-transcribe','voice.ogg','audio/ogg',true],['whisper-1','voice.ogg','audio/ogg',true]]);
status=429;await run(voice);assert.match(messages[0],/حد الاستخدام/);assert.equal(alternate,0);
status=0;await run({text:'/retryvoice',reply_to_message:voice});assert.match(messages[0],/سمعتك/);
await run({text:'/listen',reply_to_message:{...voice,from:{id:55}}});assert.equal(alternate,0);
await run({text:'/listen',reply_to_message:voice});assert.equal(alternate,1);assert.match(messages.at(-1),/12\.345/);
await run({voice:{file_size:20000000,file_id:'large'}});assert.equal(files,4);assert.match(messages[0],/١٥/);

for(const outcome of ['503','timeout','403']){
 simulated=outcome;
 const start=alternate;
 await run({text:'/listen',reply_to_message:voice});
 if(outcome==='403'){
  assert.equal(alternate-start,1);assert.match(messages[0],/صلاحية/);
 }else{
  assert.equal(alternate-start,2);assert.match(messages.at(-1),/12\.345/);
 }
}
async function health(){
 return handler(new Request('https://test',{method:'POST',headers:{'X-Shooter-Dispatch-Secret':'fixture-only'},body:JSON.stringify({action:'voice_health'})}));
}
assert.equal((await health()).status,403);
assert.equal(checks,0);
authorized=true;
assert.deepEqual(await (await health()).json(),{primary:{status:200},alternate:{status:200},lite:{status:200}});
assert.equal(checks,3);
