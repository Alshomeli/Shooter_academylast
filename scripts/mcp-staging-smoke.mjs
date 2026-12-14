// Run with Node 22+ and valid short-lived Shooter test access tokens.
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
const expectedSubjects={MANAGER:1,ACCOUNTANT:2,COACH:3,COACH_B:4,GOALKEEPER:5,ASSISTANT:6,RECEPTIONIST:7};
function testIdentity(token,role){
  const payload=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString());
  assert(payload.sub==="13900000-0000-4000-8000-00000000000"+expectedSubjects[role],role+" wrong fixture identity");
  assert(payload.iss==="https://isqsnmtfdsmokbzvktkc.supabase.co/auth/v1",role+" wrong test issuer");
  assert(payload.exp>Date.now()/1000,role+" expired test session");
}
if(process.argv.includes("--public-only")) { console.log("PASS public-only checks; authenticated checks not run"); process.exit(0); }
let tested=0;
for(const [role,allowed] of Object.entries(roles)){
  const token=process.env["SHOOTER_TEST_"+role+"_TOKEN"];
  if(!token){console.log("SKIP "+role+" (no session)");continue;}
  testIdentity(token,role);
  const init=await rpc(token,"initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"shooter-test-smoke",version:"1.0.0"}});
  const version=init.protocolVersion;
  await rpc(token,"notifications/initialized",{},version,true);
  const listed=await rpc(token,"tools/list",{},version);
  assert(tools.every(name=>listed.tools.some(t=>t.name===name)),"missing read tool");
  for(const name of tools){
    const result=await rpc(token,"tools/call",{name,arguments:{limit:2}},version);
    if(!allowed.includes(name)){
      assert(result.isError===true && JSON.stringify(result.content).includes("insufficient_role"),role+" expected explicit role denial "+name);
    }else{
      assert(!result.isError,role+" failed "+name);
      const data=result.structuredContent??JSON.parse(result.content[0].text);
      assert(data.role===expectedRoles[role],role+" returned wrong role");
      assert(Array.isArray(data.rows)&&data.rows.length<=2&&Number.isInteger(data.total),name+" malformed pagination");
    }
    console.log("PASS "+role+" "+name);
  }
  const expected={MANAGER:2,ACCOUNTANT:2,COACH:2,COACH_B:0,GOALKEEPER:0,ASSISTANT:2,RECEPTIONIST:2};
  for(const name of ["أحمد اختبار 139","احمد اختبار 139"]){
    const res=await rpc(token,"tools/call",{name:"search_players",arguments:{name,limit:10}},version);
    assert(!res.isError,role+" name search failed");
    const data=res.structuredContent??JSON.parse(res.content[0].text);
    assert(data.total===expected[role],role+" name search scope mismatch");
    assert(data.rows.every(row=>["qa139-p1","qa139-p2"].includes(row.id)),role+" unexpected fixture row");
  }
  tested++;
}
assert(tested===Object.keys(roles).length,"incomplete role coverage; supply all seven test sessions");
console.log("PASS all role smoke checks");
