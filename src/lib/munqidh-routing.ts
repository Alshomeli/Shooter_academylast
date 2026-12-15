import type { ManagementAIPersona } from './ai-assistant';
import type { Role } from '@/types';

export function canDisplayMunqidh(accountRole: Role | undefined, activeRole: Role) {
  return accountRole === 'manager' && activeRole === 'manager';
}

export function resolveMunqidhQuestion(role:string,question:string,previous?:ManagementAIPersona):{persona:ManagementAIPersona;prompt:string;localReply?:string}{
 const q=question.trim();
 const n=q.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه');
 const follow=/^(?:كمل|اكمل|تابع|واصل|عطني التفاصيل|اعطني التفاصيل|راجع|continue|details|more)[.!؟?\s]*$/i.test(n);
 const allowed:Record<string,ManagementAIPersona[]>={manager:['financial','operations','documents','communication','players','training','matches','scout'],accountant:['financial'],receptionist:['operations'],coach:['players','training','matches','scout']};
 const fallback:ManagementAIPersona=role==='accountant'?'financial':role==='coach'?'training':'operations';
 let persona:ManagementAIPersona=fallback;
 let prompt=q;
 if(follow && previous && allowed[role]?.includes(previous)){
  persona=previous;
  // Use a fixed topic-only follow-up; never resend private historical questions or answers.
  const topics:Record<ManagementAIPersona,[string,string]>={financial:['اعطني تقرير الاشتراكات والمدفوعات بالتفصيل','Give a detailed subscription and payment report'],operations:['اعطني ملخص التشغيل بالتفصيل','Give a detailed operations summary'],players:['اعطني ملخص اللاعبين بالتفصيل','Give a detailed player summary'],training:['اعطني ملخص التدريبات المسجلة','Summarize recorded training sessions'],matches:['اعطني ملخص المباريات','Summarize matches'],documents:['اعطني ملخص المستندات','Summarize documents'],communication:['اعطني ملخص التواصل','Summarize communication'],scout:['اعطني ملخص التقييمات المنشورة','Summarize published evaluations']};
  prompt=topics[persona][/\p{Script=Arabic}/u.test(q)?0:1];
 }else if(role==='manager'){
  // The operations snapshot has totals only. Never invent a list of absent players.
  if(previous==='players' && /^و?منو? منهم غا(?:ئ|ي)ب[؟?!.]*$/.test(n.replace(/\s+/g,' '))){
   return {persona:'operations',prompt:q,localReply:'أفهم أنك تقصد اللاعبين في السؤال السابق. بيانات الحضور المتاحة لي مجمّعة ولا تحدد أسماء الغائبين منهم. راجع سجل الحضور للحصة المطلوبة.'};
  }
  if(/(?:ملخص|تقرير|مراجعه).*(?:شامل|الاكاديميه بالكامل)|(?:comprehensive|overall|full academy).*summary|academy overview/i.test(n))persona='operations';
  else if(/اشتراك|ايراد|دفع|مسدد|يسدد|سداد|مستحق|مصروف|رسوم|(?<!اج)مالي|ما\s+سدد|payment|revenue|fee|subscription/i.test(n))persona='financial';
  else if(/تدريب|حصه|حصص/.test(n) && /فريق|فرق|فئه|فئات/.test(n)
    && !/حضور|غياب|تسجيل|مدرب|موظف|تقييم|مبار|طلب/.test(n))persona='training';
  else if(/فئات|فئه|فرق|فريق|age groups?|categor(?:y|ies)|teams?/i.test(n) && !/تقييم|مبار|حضور|غياب|evaluation|match|attendance/i.test(n))persona='operations';
  else if(/موظف|مدرب|طاقم|تسجيل|طلب|حضور|غياب|staff|coach|employee|attendance|registration/i.test(n))persona='operations';
  else if(/تدريب|حصه|حصص|training|session/i.test(n))persona='training';
  else if(/مبار|match/i.test(n))persona='matches';
  else if(/لاعب|تقييم|player|rating/i.test(n))persona='players';
 }else if(role==='coach'){
  if(/مبار|match/i.test(n))persona='matches';
  else if(/لاعب|تقييم|player|rating/i.test(n))persona='players';
 }
 return {persona,prompt};
}
export function cleanMunqidhReply(reply:string):string{
 return reply.replace(/^\s*#{1,6}\s+/gm,'').replace(/\*\*([^*]+)\*\*/g,'$1').replace(/^\s*[-*_]{3,}\s*$/gm,'').replace(/^\s*\*\s+/gm,'• ').trim();
}
