import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { webhook, commandFor } from "../supabase/functions/whatsapp-manager-qa/core.ts";

const phoneId="10000001", managerWaId="97300000000", appSecret="synthetic-not-a-real-meta-key", now=1760000000000;
const payload=(patch={},dest=phoneId)=>({object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{messaging_product:"whatsapp",metadata:{phone_number_id:dest},messages:[{
  type:"text",from:managerWaId,id:"wamid.fixture",timestamp:String(now/1000),text:{body:"ملخص اليوم"},...patch
}]}}]}]});
function request(input,valid=true){
 const body=JSON.stringify(input);
 const signature="sha256="+createHmac("sha256",valid?appSecret:"wrong-fixture-key").update(body).digest("hex");
 return new Request("https://example.test/callback",{method:"POST",headers:{"x-hub-signature-256":signature},body});
}
function fixture(){
 const seen=new Set(), messages=[], claims=[];
 return {messages,claims,p:{phoneId,managerWaId,appSecret,verifyToken:"synthetic-verify-token",now:()=>now,
  async claim(id,command){
   claims.push(command);
   if(seen.has(id))return {status:"ignored"};
   seen.add(id);
   return {status:"ready",day:"2026-01-01",present:3,overdue_count:2,overdue_amount:50};
  },
  async send(to,text){messages.push({to,text});}
 }};
}
test("challenge checks the configured token",async()=>{
 const {p}=fixture(); const url=`https://example.test/callback?hub.mode=subscribe&hub.challenge=123&hub.verify_token=`;
 const ok=await webhook(new Request(url+p.verifyToken),p);
 assert.equal(ok.status,200);assert.equal(await ok.text(),"123");
 assert.equal((await webhook(new Request(url+"no"),p)).status,403);
});
test("webhook rejects a wrong signature before data access",async()=>{
 const {p,claims}=fixture(); assert.equal((await webhook(request(payload(),false),p)).status,403);assert.equal(claims.length,0);
});
test("ignores wrong sender, wrong destination, non-text and old events",async()=>{
 const {p,claims}=fixture();
 for(const event of [payload({from:"97300000001"}),payload({},"10000002"),payload({type:"image"}),payload({timestamp:"1"})])
  assert.equal((await webhook(request(event),p)).status,200);
 assert.equal(claims.length,0);
});
test("signed allowlisted event returns only aggregate data and replies once",async()=>{
 const {p,messages}=fixture();
 await Promise.all([webhook(request(payload()),p),webhook(request(payload()),p)]);
 assert.equal(messages.length,1); assert.equal(messages[0].to,managerWaId);
 assert.match(messages[0].text,/الحاضرون اليوم: 3/);
 assert.match(messages[0].text,/انتهت قبل اليوم: 2/);
});
test("only three supported read commands; writes and arbitrary text get help",()=>{
 assert.equal(commandFor("كم لاعب حضر اليوم؟"),"attendance");
 assert.equal(commandFor("كم إجمالي الاشتراكات المتأخرة؟"),"overdue");
 assert.equal(commandFor("اعتمد دفعة وحط اللاعب حاضر"),"help");
});
test("data-store failure is retryable without leaking the cause; oversize received data is rejected",async()=>{
 const {p,messages}=fixture();
 p.claim=async()=>{throw new Error("private detail")};
 const error=await webhook(request(payload()),p);
 assert.equal(error.status,503);assert.equal(await error.text(),"Temporary error");
 assert.equal((await webhook(request(payload({text:{body:"x".repeat(70000)}})),p)).status,413);
 assert.equal(messages.length,0);
});
