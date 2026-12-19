import { webhook,type Pilot,type State } from "./core.ts";

const target="https://isqsnmtfdsmokbzvktkc.supabase.co";
function pilot():Pilot|null {
  const e=(k:string)=>Deno.env.get(k)?.trim()??"";
  const url=e("SUPABASE_URL").replace(/\/$/,"");
  if(url!==target || e("SHOOTER_WA_QA_ENABLED")!=="true") return null;
  const serviceKey=e("SUPABASE_SERVICE_ROLE_KEY"), accessToken=e("SHOOTER_WA_QA_ACCESS_TOKEN");
  const appSecret=e("SHOOTER_WA_QA_APP_SECRET"), verifyToken=e("SHOOTER_WA_QA_VERIFY_TOKEN");
  const phoneId=e("SHOOTER_WA_QA_PHONE_ID"), managerWaId=e("SHOOTER_WA_QA_MANAGER_WA_ID");
  const userId=e("SHOOTER_WA_QA_MANAGER_USER_ID"), ver=e("SHOOTER_WA_QA_GRAPH_VERSION");
  if(!serviceKey || !accessToken || verifyToken.length<32 || appSecret.length<24
     || !/^\d{7,24}$/.test(phoneId) || !/^\d{7,15}$/.test(managerWaId)
     || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId) || !/^v\d{2}\.0$/.test(ver)) return null;
  return {appSecret,verifyToken,phoneId,managerWaId,
    async claim(id,command) {
      const res=await fetch(url+"/rest/v1/rpc/shooter_whatsapp_manager_qa_claim",{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(6000),
        headers:{apikey:serviceKey,Authorization:"Bearer "+serviceKey,"Content-Type":"application/json"},
        body:JSON.stringify({p_manager:userId,p_message:id,p_command:command}),
      });
      if(!res.ok) throw new Error("qa_rpc_failed");
      return await res.json() as State;
    },
    async send(recipient,message){
      const res=await fetch(`https://graph.facebook.com/${ver}/${phoneId}/messages`,{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(6000),
        headers:{Authorization:"Bearer "+accessToken,"Content-Type":"application/json"},
        body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",to:recipient,type:"text",text:{preview_url:false,body:message}}),
      });
      const result=await res.json().catch(()=>null);
      if(!res.ok || typeof result?.messages?.[0]?.id!=="string") throw new Error("qa_provider_send_failed");
    },
  };
}
Deno.serve(async req=>{
  const p=pilot();
  if(!p) return new Response(null,{status:404});
  try{return await webhook(req,p);}catch{return new Response(null,{status:503});}
});
