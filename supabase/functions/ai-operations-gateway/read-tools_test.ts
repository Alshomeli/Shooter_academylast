import { canRead, normalizeName, pageInput, readOperations } from "./read-tools.ts";
Deno.test("role boundaries", () => {
  if (canRead("list_unpaid_subscriptions","coach") || canRead("search_players","parent") || canRead("constructor","manager")) throw new Error("access leak");
  if (!canRead("list_unpaid_subscriptions","accountant") || !canRead("search_players","coach")) throw new Error("unexpected denial");
});
Deno.test("Arabic spelling", () => {
  if (normalizeName("أَحمد علي") !== normalizeName("احمد على")) throw new Error("normalization failed");
});
Deno.test("page limits", () => {
  let denied = false;
  try { pageInput({limit:51}); } catch { denied=true; }
  if (!denied) throw new Error("unbounded page");
});

function assert(ok: unknown) { if (!ok) throw new Error("assertion failed"); }
Deno.test("denied and malformed reads never access database", async () => {
  const client={from(){throw new Error("unexpected database call");}} as unknown as Parameters<typeof readOperations>[0];
  const cases: [string,string,Record<string,unknown>,string][] = [
    ["list_unpaid_subscriptions","coach",{},"insufficient_role"],
    ["list_registration_requests","accountant",{},"insufficient_role"],
    ["search_players","parent",{},"insufficient_role"],
    ["list_teams","manager",{playerId:"x"},"unsupported_filter"],
    ["list_attendance","manager",{from:"2026-02-30"},"invalid_date"],
    ["list_attendance","manager",{from:"2026-12-15",to:"2026-12-14"},"invalid_date_range"],
    ["search_players","manager",{limit:null},"invalid_pagination"],
    ["search_players","manager",{name:"ً"},"invalid_name"],
  ];
  for(const [op,role,params,expected] of cases){
    let code="";try{await readOperations(client,{id:"test",role},op,params);}catch(e){code=(e as {code:string}).code;}
    assert(code===expected);
  }
});
Deno.test("financial reads retain orphan subscriptions and select no private fields", async () => {
  let columns="", table="";
  const chain={select(s:string){columns=s;return this;},eq(){return this;},order(){return this;},range(){return Promise.resolve({data:[{id:"s",amount:25,players:null}],count:1,error:null});}};
  const client={from(s:string){table=s;return chain;}} as unknown as Parameters<typeof readOperations>[0];
  const result=await readOperations(client,{id:"test",role:"manager"},"list_unpaid_subscriptions",{});
  assert(table==="subscriptions" && !columns.includes("!inner") && !/national_id|phone|salary|email/.test(columns));
  assert(result.total===1 && result.rows.length===1);
});
