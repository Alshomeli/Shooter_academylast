import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
const origins=new Set(["https://shooter.academy","https://www.shooter.academy","http://localhost:5173"]);
const roles=new Set(["manager","coach","accountant","receptionist"]);
Deno.serve(async req=>{
 const origin=req.headers.get("origin")??"";
 const headers={"Access-Control-Allow-Origin":origins.has(origin)?origin:"https://shooter.academy","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Content-Type":"application/json","Vary":"Origin"};
 const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 const auth=req.headers.get("authorization");
 if(!auth?.startsWith("Bearer "))return json({error:"authentication_required"},401);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
 if(!url||!anon)return json({error:"server_configuration_error"},503);
 const sb=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error}=await sb.auth.getUser();
 if(error||!user)return json({error:"invalid_session"},401);
 const {data:staff,error:staffError}=await sb.from("staff").select("role,status").eq("user_id",user.id).maybeSingle();
 if(staffError||staff?.status!=="active"||!roles.has(staff.role))return json({error:"staff_access_required"},403);
 if(Deno.env.get("MUNQIDH_REALTIME_ENABLED")!=="true")return json({error:"realtime_disabled"},503);
 const apiKey=Deno.env.get("OPENAI_API_KEY");
 if(!apiKey)return json({error:"realtime_not_configured"},503);
 let lang="ar";try{const b=await req.json();if(b.lang==="en")lang="en"}catch{return json({error:"invalid_json"},400)}
 try{
  const r=await fetch("https://api.openai.com/v1/realtime/client_secrets",{method:"POST",headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json","OpenAI-Safety-Identifier":Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(user.id))),b=>b.toString(16).padStart(2,"0")).join("")},signal:AbortSignal.timeout(15000),body:JSON.stringify({expires_after:{anchor:"created_at",seconds:60},session:{type:"realtime",model:"gpt-realtime",instructions:lang==="ar"?"أنت المنقذ الصوتي التجريبي في شوتر. تحدث باللهجة البحرينية الواضحة. حافظ على الأرقام والأسماء ولا تخترع معلومات. لا تملك وصولاً لبيانات الأكاديمية أو أدوات تنفيذ في هذه النسخة؛ اذكر ذلك بوضوح عند طلبها. لا تطلب معلومات شخصية. أجب باللغة التي يتحدث بها المستخدم.":"You are Shooter's experimental voice assistant. You have no access to academy records or execution tools. Never invent academy data or request personal details.",audio:{input:{transcription:{model:"gpt-4o-mini-transcribe",language:lang},turn_detection:{type:"server_vad",create_response:true,interrupt_response:true}},output:{voice:"marin"}}}})});
  if(!r.ok){console.error("realtime_session_failed",r.status);return json({error:"realtime_provider_unavailable"},502)}
  const result=await r.json();
  if(typeof result.value!=="string")return json({error:"invalid_provider_response"},502);
  return json({value:result.value,expires_at:result.expires_at});
 }catch{return json({error:"realtime_connection_failed"},502)}
});
