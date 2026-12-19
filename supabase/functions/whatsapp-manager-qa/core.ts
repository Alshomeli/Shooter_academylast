// One allowlisted manager, three aggregate-only replies, no model or write commands.
export type Command = "overview" | "attendance" | "overdue" | "help";
export type State = {status:"ignored"} | {status:"ready"; day:string; present:number; overdue_count:number; overdue_amount:number};
export type Pilot = {
  appSecret:string; verifyToken:string; phoneId:string; managerWaId:string;
  claim(id:string, command:Command):Promise<State>;
  send(recipient:string,message:string):Promise<void>;
  now?:()=>number;
};
export function commandFor(text:string):Command {
  const q=text.normalize("NFKC").trim().replace(/[\u064B-\u065F\u0640؟?!.,]/g,"").replace(/[أإآ]/g,"ا").replace(/\s+/g," ");
  if (["ملخص اليوم","ملخص اليوم في شوتر"].includes(q)) return "overview";
  if (["كم لاعب حضر اليوم","كم لاعب حضر","حضور اليوم"].includes(q)) return "attendance";
  if (["كم اجمالي الاشتراكات المتاخرة","الاشتراكات المتاخرة","كم الاشتراكات المتاخرة"].includes(q)) return "overdue";
  return "help";
}
function reply(command:Command, row:Extract<State,{status:"ready"}>):string {
  const money = new Intl.NumberFormat("ar-BH",{minimumFractionDigits:3,maximumFractionDigits:3});
  const attendance = `اللاعبون الحاضرون اليوم: ${row.present}`;
  const overdue = `اشتراكات غير مدفوعة انتهت قبل اليوم: ${row.overdue_count}، بإجمالي ${money.format(row.overdue_amount)} د.ب.`;
  return "شوتر تست\n" + (command==="overview" ? `ملخص ${row.day} (بتوقيت البحرين)\n${attendance}\n${overdue}`
  : command==="attendance" ? attendance : command==="overdue" ? overdue
  : "الأوامر: ملخص اليوم، كم لاعب حضر اليوم؟، كم إجمالي الاشتراكات المتأخرة؟");
}
const str = (s:string, status=200)=>new Response(s,{status,headers:{"cache-control":"no-store","content-type":"text/plain; charset=utf-8"}});
function fixedEqual(a:string,b:string) {
  const aa=new TextEncoder().encode(a), bb=new TextEncoder().encode(b);
  if(aa.length!==bb.length) return false;
  let diff=0;
  for(let i=0;i<aa.length;i++) diff |= aa[i]^bb[i];
  return diff===0;
}
async function boundedBody(req:Request):Promise<Uint8Array<ArrayBuffer>|null> {
  if(!req.body) return null;
  const reader=req.body.getReader(), out=new Uint8Array(65536);
  let size=0;
  for(;;) {
    const r=await reader.read();
    if(r.done) return out.slice(0,size);
    if(size+r.value.length>out.length){await reader.cancel();return null;}
    out.set(r.value,size);
    size+=r.value.length;
  }
}
type Event = {object?:string;entry?:Array<{changes?:Array<{field?:string;value?:{messaging_product?:string;metadata?:{phone_number_id?:string};messages?:Array<{type?:string;from?:string;id?:string;timestamp?:string;text?:{body?:string}}>}}>}>};
export async function webhook(req:Request,p:Pilot):Promise<Response> {
  if(req.method==="GET"){
    const q=new URL(req.url).searchParams;
    const token=q.get("hub.verify_token")??"";
    const challenge=q.get("hub.challenge")??"";
    return q.get("hub.mode")==="subscribe" && /^\d{1,64}$/.test(challenge) && fixedEqual(token,p.verifyToken)
      ? str(challenge) : str("Forbidden",403);
  }
  if(req.method!=="POST") return str("Method not allowed",405);
  const sig=/^sha256=([\da-f]{64})$/i.exec(req.headers.get("x-hub-signature-256")??"");
  if(!sig) return str("Forbidden",403);
  const bytes=await boundedBody(req);
  if(!bytes) return str("Invalid size",413);
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(p.appSecret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  const mac=Uint8Array.from(sig[1].match(/../g)??[],s=>Number.parseInt(s,16));
  if(!await crypto.subtle.verify("HMAC",key,mac,bytes)) return str("Forbidden",403);
  let evt:Event;
  try { evt=JSON.parse(new TextDecoder().decode(bytes)); } catch {return str("Invalid JSON",400);}
  if(evt?.object!=="whatsapp_business_account" || !Array.isArray(evt.entry)) return str("OK");
  const now=Math.floor((p.now?.()??Date.now())/1000);
  try{
    for(const entry of evt.entry) for(const change of Array.isArray(entry?.changes)?entry.changes:[]) {
      const v=change?.value;
      if(change?.field!=="messages" || v?.messaging_product!=="whatsapp" || v.metadata?.phone_number_id!==p.phoneId || !Array.isArray(v.messages)) continue;
      for(const m of v.messages){
        const t=Number(m?.timestamp);
        if(m?.type!=="text" || m.from!==p.managerWaId || typeof m.id!=="string" || !/^wamid\.[A-Za-z0-9_+=/-]{1,240}$/.test(m.id)
          || !Number.isSafeInteger(t) || t<now-3600 || t>now+120 || typeof m.text?.body!=="string" || m.text.body.length>320) continue;
        const command=commandFor(m.text.body);
        const row=await p.claim(m.id,command);
        if(row.status==="ready"){
          try{await p.send(p.managerWaId,reply(command,row));}
          catch {console.warn("whatsapp_qa_send_failed_no_automatic_resend");}
        }
      }
    }
  }catch{ return str("Temporary error",503); }
  return str("OK");
}
