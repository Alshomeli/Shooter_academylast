type Obj=Record<string,unknown>;
const obj=(x:unknown):Obj=>x&&typeof x==='object' ? x as Obj : {};
const arr=(x:unknown):unknown[]=>Array.isArray(x)?x:[];
const id=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9_:.+=/-]{8,255}$/.test(x)?x:'';
export interface ReceiptReply { messageId:string; replyId:string; mediaId:string; sender:string; }
export function receiptReplies(body:unknown, businessPhoneId:string):ReceiptReply[] {
  if (!/^\d{5,32}$/.test(businessPhoneId) || obj(body).object!=='whatsapp_business_account') return [];
  const unique=new Map<string,ReceiptReply>();
  for (const e of arr(obj(body).entry)) for (const ch of arr(obj(e).changes)) {
    const val=obj(obj(ch).value);
    if (obj(ch).field!=='messages'||obj(val.metadata).phone_number_id!==businessPhoneId) continue;
    for(const raw of arr(val.messages)) {
      const m=obj(raw), media=obj(m.image);
      const messageId=id(m.id),replyId=id(obj(m.context).id),mediaId=media.id,sender=m.from;
      if(m.type!=='image'||!messageId||!replyId||typeof mediaId!=='string'||!/^\d{5,32}$/.test(mediaId)||
        typeof sender!=='string'||!/^\d{8,15}$/.test(sender))continue;
      unique.set(messageId,{messageId,replyId,mediaId,sender});
      if(unique.size===20)return [...unique.values()];
    }
  }
  return [...unique.values()];
}
export function isMetaAttachmentUrl(raw:unknown):raw is string {
  if(typeof raw!=='string')return false;
  try {const u=new URL(raw);return u.origin==='https://lookaside.fbsbx.com'&&!u.username&&!u.password&&u.pathname.startsWith('/whatsapp_business/attachments/');}
  catch {return false;}
}
export function receiptImageType(bytes:Uint8Array):'image/jpeg'|'image/png'|null {
  if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n))return 'image/png';
  if(bytes.length>=5&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)return 'image/jpeg';
  return null;
}
