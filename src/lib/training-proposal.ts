// A coach may request an editable proposal. Never send player names, identifiers,
 // free-text evaluations, session titles or other personal fields in the request.
export const TRAINING_TOPICS = [
  {id:'passing',ar:'التمرير والاستلام',en:'Passing and receiving'},
  {id:'possession',ar:'الاستحواذ',en:'Possession'},
  {id:'finishing',ar:'الإنهاء أمام المرمى',en:'Finishing'},
  {id:'defending',ar:'التنظيم الدفاعي',en:'Defending'},
  {id:'dribbling',ar:'المراوغة والتحكم',en:'Dribbling and ball control'},
  {id:'transition',ar:'التحول السريع',en:'Transitions'},
  {id:'goalkeeping',ar:'تدريب حراس المرمى',en:'Goalkeeping'},
  {id:'coordination',ar:'التوافق والحركة',en:'Movement and coordination'},
] as const;
type TopicId = typeof TRAINING_TOPICS[number]['id'];
type PastSession = {teamId:string;title:string;sessionDate:string};
type Evaluation = {teamId:string;playerId:string;status:string;evaluationDate:string;technicalScore:number|null;tacticalScore:number|null;physicalScore:number|null;mentalScore:number|null};
const patterns: Record<TopicId,RegExp> = {
 passing:/تمرير|استلام|pass|receiv/i, possession:/استحواذ|possession/i,
 finishing:/انهاء|إنهاء|تسديد|finish|shoot/i, defending:/دفاع|defen/i,
 dribbling:/مراوغ|تحكم|dribbl|ball control/i,transition:/تحول|transition/i,
 goalkeeping:/حراس|حارس|goalkeep/i, coordination:/توافق|coordination|movement/i,
};
export function buildTrainingProposalPrompt({teamId,ageGroup,date,duration,sessions,evaluations,ar}:{
 teamId:string;ageGroup:string;date:string;duration:number;sessions:PastSession[];evaluations:Evaluation[];ar:boolean;
}) {
  const recent = sessions.filter(s => s.teamId===teamId && s.sessionDate<date).sort((a,b)=>b.sessionDate.localeCompare(a.sessionDate)).slice(0,8);
  const recentTopics = recent.map(s=>TRAINING_TOPICS.find(t=>patterns[t.id].test(s.title))?.id??'unknown');
  const byPlayer = new Map<string,Evaluation>();
  for (const e of evaluations) {
    if (e.teamId!==teamId || e.status!=='published' || e.evaluationDate>date) continue;
    const current=byPlayer.get(e.playerId);
    if (!current || current.evaluationDate<e.evaluationDate) byPlayer.set(e.playerId,e);
  }
  const latest=[...byPlayer.values()];
  const means = Object.fromEntries((['technicalScore','tacticalScore','physicalScore','mentalScore'] as const).map(key=>{
    const scores=latest.map(e=>e[key]).filter((v):v is number=>typeof v==='number' && Number.isFinite(v));
    return [key,scores.length>=3?Math.round(scores.reduce((a,b)=>a+b,0)/scores.length*10)/10:null];
  }));
  // Age group is limited to numbers, not an arbitrary user-provided label.
  const age=ageGroup.match(/\d{1,4}/g)?.slice(0,3).join('/')||'unspecified';
  const context = JSON.stringify({ageGroup:age,minutes:duration,recentTopics,means,minimumSample:3});
  const choices=TRAINING_TOPICS.map(t=>t.id).join(', ');
  const request=ar
    ? `اقترح خطة تدريب كرة قدم جديدة لمدة ${duration} دقيقة للفئة المحددة. اختر نوعا مناسبا من الرموز التالية: ${choices}. تجنب تكرار الأنواع الأحدث قدر الإمكان، واستفد من متوسطات التقييم الجماعية المتاحة دون افتراض بيانات ناقصة أو ترتيب اللاعبين. أول سطر TYPE: ثم رمز واحد فقط، ثم خطة بالعربية تشمل الأهداف والتمارين ومراحل المدة والتدرج وقياس الأداء والسلامة. إذا كانت البيانات غير كافية اذكر ذلك. `
    : `Suggest a new football training plan for ${duration} minutes. Choose one topic code from: ${choices}. Vary the recent topics, use available aggregate scores without inventing missing data or ranking players. First line TYPE: followed by one code only, then the English plan with objectives, drills, timing, progressions, performance measures and safety. Say when data is insufficient. `;
  return request+context;
}
export function parseTrainingProposal(reply:string) {
  const trimmed=reply.trim();
  const match=trimmed.match(/^\s*(?:\*\*|#+\s*)?TYPE\s*:\s*([a-z]+)(?:\*\*)?\s*\r?\n/i);
  const topic=match?TRAINING_TOPICS.find(t=>t.id===match[1].toLowerCase()):undefined;
  return {topicId:topic?.id,body:(topic && match?trimmed.slice(match[0].length).trim():trimmed).slice(0,12000)};
}
