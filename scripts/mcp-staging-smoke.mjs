// Run with Node 22+ and Shooter test-only credentials in environment secrets.
import { createClient } from '@supabase/supabase-js';
const base = "https://isqsnmtfdsmokbzvktkc.supabase.co/functions/v1/chatgpt-mcp";
const tools = ["search_players","list_coaches","list_teams","list_unpaid_subscriptions","list_attendance","list_evaluations","list_registration_requests"];
const roles = {
  MANAGER: tools,
  ACCOUNTANT: ["search_players","list_coaches","list_teams","list_unpaid_subscriptions","list_attendance"],
  COACH: ["search_players","list_teams","list_attendance","list_evaluations"],
  COACH_B: ["search_players","list_teams","list_attendance","list_evaluations"],
  GOALKEEPER: ["search_players","list_teams","list_attendance","list_evaluations"],
  ASSISTANT: ["search_players","list_teams","list_attendance","list_evaluations"],
  RECEPTIONIST: ["search_players","list_coaches","list_teams","list_attendance"]
};
function assert(ok,message) { if (!ok) throw new Error(message); }
let id=0;
async function rpc(token, method, params={}, version="2025-03-26", notification=false) {
  const response=await fetch(base+"/mcp",{
    method:"POST",
    redirect:"error",
    headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json, text/event-stream","MCP-Protocol-Version":version},
    body:JSON.stringify({jsonrpc:"2.0",...(notification?{}:{id:++id}),method,params}),
    signal:AbortSignal.timeout(20000)
  });
  assert(response.ok,method+" HTTP "+response.status);
  if(notification) return;
  const raw=await response.text();
  const messages=response.headers.get("content-type")?.includes("text/event-stream")
    ? raw.split("\n").filter(x=>x.startsWith("data:")).map(x=>JSON.parse(x.slice(5)))
    : [JSON.parse(raw)];
  const message=messages.find(x=>x.id===id);
  assert(message && !message.error,method+" protocol error");
  return message.result;
}
const health=await fetch(base+"/health",{redirect:"error",signal:AbortSignal.timeout(20000)});
assert(health.ok,"health failed");
const info=await health.json();
assert(info.version==="1.1.0","unexpected staging version");
const anonymous=await fetch(base+"/mcp",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"}),redirect:"error",signal:AbortSignal.timeout(20000)});
assert(anonymous.status===401,"unauthenticated request not rejected");
console.log("PASS health and anonymous rejection");
const expectedRoles={MANAGER:"manager",ACCOUNTANT:"accountant",COACH:"coach",COACH_B:"coach",GOALKEEPER:"coach",ASSISTANT:"coach",RECEPTIONIST:"receptionist"};
const expectedSubjects={"MANAGER":"a724c0aa-a2ec-4b3f-91b9-509eb3252374","ACCOUNTANT":"ec52b3f0-3872-418b-bf23-76b24212e85d","COACH":"f51fd163-80b3-4eec-b06c-765413703c90","COACH_B":"20204f80-061a-4a87-942e-fb01b431bf6d","GOALKEEPER":"3ced5d54-9ba2-4fa2-a6c5-5cc9204c2fd0","ASSISTANT":"2866bed5-bb97-4466-b9bd-89826c6c17f2","RECEPTIONIST":"f27af6c4-6714-48e8-91d7-0b8d28f8cf65"};
function testIdentity(token,role,subject=expectedSubjects[role]){
  const payload=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString());
  assert(payload.sub===subject,role+" wrong fixture identity");
  assert(payload.iss==="https://isqsnmtfdsmokbzvktkc.supabase.co/auth/v1",role+" wrong test issuer");
  assert(payload.exp>Date.now()/1000,role+" expired test session");
}
if(process.argv.includes("--public-only")) { console.log("PASS public-only checks; authenticated checks not run"); process.exit(0); }
assert(process.env.GITHUB_REPOSITORY==="Alshomeli/Shooter_academylast" && process.env.GITHUB_REF==="refs/heads/Staging-shooter","Authenticated test restricted to approved staging runner");
const project="https://isqsnmtfdsmokbzvktkc.supabase.co";
const key=process.env.SHOOTER_TEST_PUBLISHABLE_KEY;
assert(key?.startsWith("sb_publishable_"),"Missing test publishable key; privileged keys forbidden");
const emails={MANAGER:"qa139-manager@example.invalid",ACCOUNTANT:"qa139-accountant@example.invalid",COACH:"qa139-coach-a@example.invalid",COACH_B:"qa139-coach-b@example.invalid",GOALKEEPER:"qa139-goalkeeper@example.inval",ASSISTANT:"qa139-assistant@example.invalid",RECEPTIONIST:"qa139-receptionist@example.invalid"};
const profiles=Object.keys(roles).map(role=>({role,label:role,email:emails[role],subject:expectedSubjects[role],secret:"SHOOTER_TEST_"+role+"_PASSWORD",required:true}));
if(process.env.SHOOTER_TEST_QA172_MANAGER_PASSWORD) profiles.push({role:"MANAGER",label:"ALTERNATE_MANAGER",email:"qa172-delete-manager@example.invalid",subject:"52a22c23-73ac-40d8-9133-d8fe04fbd9fb",secret:"SHOOTER_TEST_QA172_MANAGER_PASSWORD",required:false});
let tested=0,alternatePassed=false;
async function runProfile({role,label,email,subject,secret},state){
  const allowed=roles[role];
  assert(process.env[secret],"Missing test password");
  const client=createClient(project,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:(input,init)=>fetch(input,{...init,redirect:"error",signal:AbortSignal.timeout(20000)})}});
  let signedIn=false;
  try {
  const {data,error}=await client.auth.signInWithPassword({email,password:process.env[secret]});
  if(error||!data.session){
    const code=String(error?.code??"unknown");
    state.step="login/"+(/^[a-z_]{1,48}$/.test(code)?code:"unknown");
    throw Error("official login failed");
  }
  signedIn=true;
  const token=data.session.access_token;
  if(process.env.GITHUB_ACTIONS==="true"){
    console.log("::add-mask::"+token);
    console.log("::add-mask::"+data.session.refresh_token);
  }
  state.step="identity";
  testIdentity(token,role,subject);
  assert(data.user.id===subject,role+" unexpected user");
  state.step="MCP initialize/list";
  const init=await rpc(token,"initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"shooter-test-smoke",version:"1.0.0"}});
  const version=init.protocolVersion;
  await rpc(token,"notifications/initialized",{},version,true);
  const listed=await rpc(token,"tools/list",{},version);
  assert(tools.every(name=>listed.tools.some(t=>t.name===name)),"missing read tool");
  for(const name of tools){
    state.step="MCP "+name;
    const result=await rpc(token,"tools/call",{name,arguments:{limit:2}},version);
    if(!allowed.includes(name)){
      assert(result.isError===true && JSON.stringify(result.content).includes("insufficient_role"),role+" expected explicit role denial "+name);
    }else{
      assert(!result.isError,role+" failed "+name);
      const data=result.structuredContent??JSON.parse(result.content[0].text);
      assert(data.role===expectedRoles[role],role+" returned wrong role");
      assert(Array.isArray(data.rows)&&data.rows.length<=2&&Number.isInteger(data.total),name+" malformed pagination");
    }
    console.log("PASS "+label+" "+name);
  }
  state.step="Arabic name scope";
  const expected={MANAGER:2,ACCOUNTANT:2,COACH:2,COACH_B:0,GOALKEEPER:0,ASSISTANT:2,RECEPTIONIST:2};
  for(const name of ["أحمد اختبار 139","احمد اختبار 139"]){
    const res=await rpc(token,"tools/call",{name:"search_players",arguments:{name,limit:10}},version);
    assert(!res.isError,role+" name search failed");
    const data=res.structuredContent??JSON.parse(res.content[0].text);
    assert(data.total===expected[role],role+" name search scope mismatch");
    assert(data.rows.every(row=>["qa139-p1","qa139-p2"].includes(row.id)),role+" unexpected fixture row");
  }

  // Exhaust all pages, not only the first two rows. Restrict assertions to synthetic fixture IDs.
  const fixturePlayers=Array.from({length:40},(_,i)=>"qa139-p"+(i+1));
  const permitted=fixturePlayers.filter((_,i)=>role==="COACH"||role==="ASSISTANT"?i<16:role==="COACH_B"?i>=16:role==="GOALKEEPER"?(i+1)%8===0:true);
  const expectedSet=new Set(permitted);
  async function collect(name,args={}){
    state.step="pagination "+name;
    const rows=[]; let total=null;
    for(let offset=0;offset<=10000;offset+=50){
      const res=await rpc(token,"tools/call",{name,arguments:{...args,offset,limit:50}},version);
      assert(!res.isError,role+" "+name+" paging failed");
      const data=res.structuredContent??JSON.parse(res.content[0].text);
      assert(data.role===expectedRoles[role]&&Array.isArray(data.rows)&&data.offset===offset&&data.limit===50,role+" invalid page envelope");
      assert(Number.isInteger(data.total)&&data.total>=0&&data.rows.length<=50,role+" invalid page metadata");
      if(total===null)total=data.total;
      assert(total===data.total,role+" dataset changed during test");
      rows.push(...data.rows);
      assert(data.hasMore===(offset+50<total),role+" incorrect hasMore");
      if(!data.hasMore){
        assert(rows.length===total&&new Set(rows.map(r=>r.id)).size===rows.length,role+" missing or duplicate rows");
        return rows;
      }
    }
    throw Error(role+" pagination scope exceeded");
  }
  const visible=(await collect("search_players")).filter(r=>fixturePlayers.includes(r.id));
  assert(visible.length===permitted.length&&visible.every(r=>expectedSet.has(r.id)),role+" player fixture scope mismatch");
  const attendance=(await collect("list_attendance")).filter(r=>fixturePlayers.includes(r.player_id));
  // Shooter test baseline 2026-12-18: 13 synthetic attendance rows, not the old 120-row seed.
  // Independently verified against the assigned-player RLS matrix; reject missing and cross-team rows.
  const expectedAttendance={MANAGER:13,ACCOUNTANT:13,COACH:10,COACH_B:3,GOALKEEPER:6,ASSISTANT:10,RECEPTIONIST:13}[role];
  assert(attendance.length===expectedAttendance&&attendance.every(r=>expectedSet.has(r.player_id)),role+" attendance fixture scope mismatch");
  if(allowed.includes("list_evaluations")){
    const expectedCount={MANAGER:20,COACH:9,COACH_B:11,GOALKEEPER:2,ASSISTANT:9}[role];
    const evaluations=(await collect("list_evaluations")).filter(r=>fixturePlayers.includes(r.player_id));
    assert(evaluations.length===expectedCount&&evaluations.every(r=>expectedSet.has(r.player_id)),role+" evaluation fixture scope mismatch");
  }
  if(allowed.includes("list_unpaid_subscriptions")){
    const unpaid=(await collect("list_unpaid_subscriptions")).filter(r=>fixturePlayers.includes(r.player_id));
    assert(unpaid.length===40&&unpaid.every(r=>expectedSet.has(r.player_id)&&Number(r.amount)===25),role+" subscription fixture mismatch");
  }
  console.log("PASS "+label+" exhaustive fixture scope");
  } finally {
    if(signedIn){
      const {error}=await client.auth.signOut({scope:'local'});
      if(error){state.step="session cleanup";throw Error("session cleanup failed");}
      console.log('PASS '+label+' local session sign-out');
    }
  }
}
for(const profile of profiles){
  const state={step:"login"};
  try {
    await runProfile(profile,state);
    if(profile.required)tested++;
    else alternatePassed=true;
    console.log("PASS "+profile.label+" complete authenticated integration");
  } catch {
    // Never print response bodies, tokens, names, passwords or exception stacks.
    console.error("FAIL "+profile.label+" at "+state.step);
    process.exitCode=1;
  }
}
console.log("Required fixtures passed "+tested+"/"+Object.keys(roles).length+"; alternate manager "+(alternatePassed?"PASS":"not passed"));
if(tested!==Object.keys(roles).length)process.exitCode=1;
if(!process.exitCode)console.log("PASS all role smoke checks");
