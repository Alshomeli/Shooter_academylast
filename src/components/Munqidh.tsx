import { useEffect, useRef, useState } from 'react';
import { Mic, Volume2, X, Send, AudioLines, Square } from 'lucide-react';
import { askManagementAI, type ManagementAIPersona } from '@/lib/ai-assistant';

type Recognition = {
  lang:string; continuous:boolean; interimResults:boolean;
  start():void; stop():void; abort():void;
  onresult:(event:{results:ArrayLike<ArrayLike<{transcript:string}> & {isFinal?:boolean}>})=>void;
  onerror:(event:{error?:string})=>void; onend:()=>void;
};
type Engine = new()=>Recognition;
type Turn = {question:string; reply:string; persona:ManagementAIPersona};
type Phase = 'ready'|'listening'|'waiting'|'speaking';

export default function Munqidh({role,ar}:{role:string;ar:boolean}) {
 const [open,setOpen]=useState(false);
 const [phase,setPhase]=useState<Phase>('ready');
 const [turns,setTurns]=useState<Turn[]>([]);
 const [draft,setDraft]=useState('');
 const [autoSpeak,setAutoSpeak]=useState(false);
 const [error,setError]=useState('');
 const cycle=useRef(0);
 const active=useRef<Recognition|null>(null);
 const history=useRef<Turn[]>([]);
 const loop=useRef(false);
 const dialog=useRef<HTMLDialogElement>(null);
 const end=useRef<HTMLDivElement>(null);
 const speaking=useRef(false);
 const current=useRef<SpeechSynthesisUtterance|null>(null);
 const win=window as Window & {SpeechRecognition?:Engine;webkitSpeechRecognition?:Engine};
 const EngineClass=win.SpeechRecognition??win.webkitSpeechRecognition;
 const audio=!!window.speechSynthesis;
 const lang=ar?'ar-BH':'en-US';
 function stop(){
  cycle.current++;loop.current=false;
  const recognizer=active.current;active.current=null;
  recognizer?.abort();
  if(speaking.current)window.speechSynthesis?.cancel();
  speaking.current=false;current.current=null;
  setPhase('ready');
 }
 function clear(){
  stop();history.current=[];setTurns([]);setError('');setDraft('');
 }
 useEffect(()=>{
  const pause=()=>{if(document.hidden)stop()};
  document.addEventListener('visibilitychange',pause);
  return ()=>{document.removeEventListener('visibilitychange',pause);stop()};
 },[]);
 useEffect(()=>{const show=()=>setOpen(true);window.addEventListener('shooter:open-munqidh',show);return()=>window.removeEventListener('shooter:open-munqidh',show)},[]);
 useEffect(()=>{if(open)dialog.current?.showModal()},[open]);
 useEffect(()=>{if(open)end.current?.scrollIntoView({block:'nearest'})},[open,turns,phase]);
 if(!['manager','coach','accountant','receptionist'].includes(role))return null;
 function fail(reason?:string){
  stop();
  const messages:Record<string,[string,string]>={
   'not-allowed':['إذن الميكروفون مرفوض. اسمح به في إعدادات الموقع.','Microphone permission denied. Allow it in site settings.'],
   'service-not-allowed':['خدمة التعرف على الكلام غير متاحة في المتصفح.','Speech recognition service is unavailable in this browser.'],
   'network':['تعذر الاتصال بخدمة التعرف على الكلام. جرّب Chrome مباشرة أو استخدم الكتابة.','Speech recognition network error. Try Chrome directly or type.'],
   'audio-capture':['لم يتم العثور على ميكروفون متاح.','No available microphone found.'],
   'no-speech':['لم يتم التقاط كلام. حاول مرة أخرى.','No speech detected. Try again.'],
   'language-not-supported':['لغة التعرف على الكلام غير مدعومة.','Speech recognition language is unsupported.']
  };
  const msg=messages[reason??''];
  setError(msg?msg[ar?0:1]:(ar?'تعذّر تشغيل الصوت. استخدم الكتابة أو جرّب متصفحًا آخر.':'Voice unavailable. Type or try another browser.'));
 }
 function listen(){
  if(!EngineClass||document.hidden)return fail();
  const id=++cycle.current;
  setError('');setPhase('listening');
  try{
   const mic=new EngineClass();active.current=mic;
   mic.lang=lang;mic.continuous=false;mic.interimResults=true;
   let finalText='';
   let heardText='';
   mic.onresult=e=>{
    if(id!==cycle.current)return;
    const q=Array.from(e.results,r=>r[0].transcript).join(' ').trim();
    if(!q)return;
    heardText=q;setDraft(q);
    finalText=Array.from(e.results).filter(r=>r.isFinal!==false).map(r=>r[0].transcript).join(' ').trim();
   };
   mic.onerror=e=>{if(id===cycle.current){if(heardText)setDraft(heardText);fail(e.error)}};
   mic.onend=()=>{
    if(id!==cycle.current)return;
    active.current=null;
    const q=finalText;
    if(!q){stop();if(heardText)setDraft(heardText);return}
    if(/^(توقف|وقف|خلاص|stop)[.!؟]?$/i.test(q)){stop();setDraft('');return}
    void ask(q,true);
   };
   mic.start();
  }catch{fail()}
 }
 function speak(text:string){
  if(!audio||document.hidden)return fail();
  const id=++cycle.current;
  const chunks=text.match(/[\s\S]{1,155}(?:\s|$)|[\s\S]{1,155}/gu)??[];
  // Never summarize or discard any part of the displayed reply.
  setPhase('speaking');speaking.current=true;
  function next(){
   if(id!==cycle.current)return;
   const part=chunks.shift();
   if(!part){
    speaking.current=false;current.current=null;
    if(loop.current)listen();else setPhase('ready');
    return;
   }
   try{
    const line=new SpeechSynthesisUtterance(part);current.current=line;
    line.lang=lang;line.onend=next;line.onerror=()=>{if(id===cycle.current)fail()};
    window.speechSynthesis.speak(line);
   }catch{fail()}
  }
  next();
 }
 async function ask(raw:string,voice=false){
  const q=raw.trim();
  if(!q)return;
  if(q.length>1100){stop();setError(ar?'السؤال طويل. اختصره إلى ١١٠٠ حرف.':'Limit the question to 1,100 characters.');return}
  const id=++cycle.current;
  setPhase('waiting');setError('');setDraft(q);
  const previous=history.current[history.current.length - 1];
  const persona:ManagementAIPersona=role==='accountant'?'financial':role==='receptionist'?'operations':
    role==='manager'&&/مال|اشتراك|إيراد|ايراد|دفع|مسدد|يسدد|مستحق|مصروف|رسوم|payment|revenue|fee/i.test(q)?'financial':
    /تدريب|حصة|حصص|training|session/i.test(q)?'training':
    /مبار|match/i.test(q)?'matches':
    /لاعب|تقييم|player|rating/i.test(q)?'players':
    role==='manager'&&/تسجيل|طلب|حضور|غياب|attendance|registration/i.test(q)?'operations':
    previous?.persona??(role==='coach'?'training':'operations');
  // Only the current question is sent: prior replies may contain locally rendered private records.
  const prompt=q;
  try{
   const data=await askManagementAI(persona,prompt,ar?'ar':'en',{research:false});
   if(id!==cycle.current)return;
   const reply=data.reply;
   history.current=[...history.current,{question:q,reply,persona}].slice(-8);
   setTurns(history.current);setDraft('');
   if((voice||autoSpeak)&&audio)speak(reply);else setPhase('ready');
  }catch{
   if(id===cycle.current){stop();setError(ar?'تعذر الحصول على إجابة. حاول مجددًا.':'Unable to answer. Please retry.')}
  }
 }
 const ready=phase==='ready';
 const label={ready:ar?'جاهز':'Ready',listening:ar?'أستمع…':'Listening…',waiting:ar?'أراجع البيانات…':'Checking…',speaking:ar?'أقرأ الإجابة…':'Speaking…'}[phase];
 return <>
  <button type="button" onClick={()=>setOpen(true)} className="fixed z-50 end-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] rounded-full bg-teal-700 text-white px-4 py-3 shadow-lg flex items-center gap-2"><AudioLines size={20}/>{ar?'المنقذ الذكي':'Smart Munqidh'}</button>
  {open&&<dialog ref={dialog} dir={ar?'rtl':'ltr'} aria-label={ar?'المنقذ':'Munqidh'} onClose={()=>{clear();setOpen(false)}} className="m-auto w-[94vw] max-w-md rounded-3xl bg-white text-slate-900 dark:bg-slate-900 dark:text-white backdrop:bg-slate-950/60 p-0">
   <div className="flex flex-col max-h-[85dvh] gap-3 p-4">
    <header className="flex items-center gap-3"><AudioLines/><strong>{ar?'المنقذ · شوتر':'Munqidh · Shooter'}</strong><button type="button" className="ms-auto underline" onClick={clear}>{ar?'مسح':'Clear'}</button><button type="button" aria-label={ar?'إغلاق':'Close'} onClick={()=>dialog.current?.close()}><X/></button></header>
    <p className="text-xs leading-5">{ar?'للقراءة فقط. قد يعالج المتصفح صوتك خارجيًا. تجنب المعلومات الشخصية. المحادثة الصوتية تعيد فتح الميكروفون بعد الرد حتى تقول «توقف» أو تضغط إيقاف.':'Read only. The browser may process audio remotely. Avoid personal details. Conversation reopens the mic after each reply until you say Stop or press Stop.'}</p>
    {audio&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={autoSpeak} disabled={phase!=='ready'} onChange={e=>setAutoSpeak(e.target.checked)}/>{ar?'قراءة كل إجابة صوتياً تلقائياً':'Automatically read every reply aloud'}</label>}
    <div className="overflow-y-auto min-h-24 flex-1 space-y-3">
     {!turns.length&&<p>{ar?'شنو حاب تعرف عن الأكاديمية؟':'What would you like to know?'}</p>}
     {turns.map((t,i)=><div key={i} className="space-y-2 break-words"><p className="rounded-xl bg-teal-700 text-white p-3">{t.question}</p><p className="whitespace-pre-wrap">{t.reply}</p>{audio&&<button type="button" disabled={!ready} onClick={()=>speak(t.reply)} className="inline-flex gap-2 items-center underline"><Volume2 size={16}/>{ar?'سماع الرد كاملًا':'Read aloud'}</button>}</div>)}
     <div ref={end}/>
    </div>
    <p role="status" className="text-sm">{error||label}</p>
    <form className="flex shrink-0 gap-2" onSubmit={e=>{e.preventDefault();if(ready)void ask(draft)}}>
     <input aria-label={ar?'السؤال':'Question'} placeholder={ar?'اكتب سؤالك':'Ask a question'} value={draft} onChange={e=>setDraft(e.target.value)} disabled={!ready} maxLength={1100} className="min-w-0 flex-1 border rounded-xl p-3 bg-transparent"/>
     <button type="submit" disabled={!ready||!draft.trim()} aria-label={ar?'إرسال':'Send'} className="p-3 rounded-xl bg-teal-700 text-white disabled:opacity-50"><Send size={18}/></button>
    </form>
    {!ready?<button type="button" className="rounded-xl bg-red-700 text-white p-3" onClick={()=>{if(phase==='listening'&&active.current){try{active.current.stop()}catch{stop()}}else stop()}}><Square size={16} className="inline"/> {phase==='listening'?(ar?'إنهاء التسجيل وإرسال':'Finish recording and send'):(ar?'إيقاف':'Stop')}</button>:EngineClass?<div className="flex gap-2">
     <button type="button" className="border rounded-xl flex-1 p-3" onClick={()=>{loop.current=false;listen()}}><Mic className="inline" size={18}/> {ar?'سؤال صوتي':'Ask once'}</button>
     {audio&&<button type="button" className="bg-teal-700 rounded-xl text-white flex-1 p-3" onClick={()=>{loop.current=true;listen()}}>{ar?'محادثة صوتية':'Conversation'}</button>}
    </div>:<small>{ar?'الإملاء الصوتي غير متاح في هذا المتصفح.':'Voice input is unavailable in this browser.'}</small>}
   </div>
  </dialog>}
 </>;
}
