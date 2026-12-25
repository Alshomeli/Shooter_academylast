import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Lang } from '@/types';
const inboxEnabled = import.meta.env.VITE_ENABLE_WHATSAPP_RECEIPTS_VIEW === 'true';
type Entry={id:string;received_at:string;object_path:string;parent_label:string};
export function WhatsAppReceiptInbox({lang,manager=false}:{lang:Lang;manager?:boolean}) {
 const ar=lang==='ar';
 const [items,setItems]=useState<Entry[]>([]);
 const [error,setError]=useState(false);
 const [link,setLink]=useState<{id:string;url:string}|null>(null);
 const [reload,setReload]=useState(0);
 useEffect(()=>{
  if(!inboxEnabled)return;
  let cancelled=false;
  setError(false);
  void (async()=>{
   try{
    const {data,error}=await supabase.rpc('list_whatsapp_receipt_intake');
    if(cancelled)return;
    if(error){setItems([]);setError(true);return;}
    setItems(Array.isArray(data)?data as Entry[]:[]);
   }catch{if(!cancelled){setItems([]);setError(true);}}
  })();
  return ()=>{cancelled=true;};
 },[reload]);
 async function prepare(item:Entry){
  setLink(null);setError(false);
  try {
   const {data,error}=await supabase.storage.from('whatsapp-receipt-intake').createSignedUrl(item.object_path,90);
   if(error||!data?.signedUrl){setError(true);return;}
   setLink({id:item.id,url:data.signedUrl});
  }catch{setError(true);}
 }
 if(!inboxEnabled)return null;
 return <section className="rounded-xl border border-slate-300 p-4 dark:border-slate-700" aria-label={ar?'إيصالات واتساب':'WhatsApp receipts'}>
  <div className="flex flex-wrap justify-between gap-2"><h3 className="font-bold">{ar?'إيصالات واتساب قيد المراجعة':'WhatsApp receipts pending review'}</h3>
  <button type="button" className="min-h-10 font-bold underline" onClick={()=>{setLink(null);setReload(n=>n+1);}}>{ar?'تحديث':'Refresh'}</button></div>
  <p className="text-sm">{ar?'ظهور الصورة لا يعني اعتماد الدفع.':'A received image does not mark the subscription paid.'}</p>
  {error&&<p role="alert">{ar?'تعذّر جلب بيانات الإيصالات.':'Could not open receipt information.'}</p>}
  <ul>{items.map(item=><li key={item.id} className="flex flex-wrap items-center gap-3 border-t py-2">
   {manager&&<strong>{item.parent_label}</strong>}
   <time dateTime={item.received_at}>{new Date(item.received_at).toLocaleString(ar?'ar-BH':'en-BH',{timeZone:'Asia/Bahrain'})}</time>
   {link?.id===item.id?<a className="font-bold underline" href={link.url} target="_blank" rel="noopener noreferrer">{ar?'عرض الصورة':'View image'}</a>:<button type="button" className="min-h-10 font-bold underline" onClick={()=>void prepare(item)}>{ar?'جهّز رابط الصورة':'Prepare image link'}</button>}
  </li>)}</ul>
 </section>;
}
