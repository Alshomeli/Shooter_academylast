// Run with Node 22+ and valid short-lived Shooter test access tokens.
const base = "https://isqsnmtfdsmokbzvktkc.supabase.co/functions/v1/chatgpt-mcp";
const tools = ["search_players","list_coaches","list_teams","list_unpaid_subscriptions","list_attendance","list_evaluations","list_registration_requests"];
const roles = {
  MANAGER: tools,
  ACCOUNTANT: ["search_players","list_coaches","list_teams","list_unpaid_subscriptions","list_attendance"],
  COACH: ["search_players","list_teams","list_attendance","list_evaluations"],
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
let tested=0;
for(const [role,allowed] of Object.entries(roles)){
  const token=process.env["SHOOTER_TEST_"+role+"_TOKEN"];
  if(!token){console.log("SKIP "+role+" (no session)");continue;}
  const init=await rpc(token,"initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"shooter-test-smoke",version:"1.0.0"}});
  const version=init.protocolVersion;
  await rpc(token,"notifications/initialized",{},version,true);
  const listed=await rpc(token,"tools/list",{},version);
  assert(tools.every(name=>listed.tools.some(t=>t.name===name)),"missing read tool");
  for(const name of tools){
    const result=await rpc(token,"tools/call",{name,arguments:{limit:2}},version);
    if(!allowed.includes(name)){
      assert(result.isError===true,role+" unexpectedly allowed "+name);
    }else{
      assert(!result.isError,role+" failed "+name);
      const data=result.structuredContent??JSON.parse(result.content[0].text);
      assert(Array.isArray(data.rows)&&data.rows.length<=2&&Number.isInteger(data.total),name+" malformed pagination");
    }
    console.log("PASS "+role+" "+name);
  }
  tested++;
}
assert(tested===Object.keys(roles).length,"incomplete role coverage; supply all six test sessions");
console.log("PASS all role smoke checks");
