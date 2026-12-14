import { createClient } from '@supabase/supabase-js';
import { resolveMunqidhQuestion } from '../src/lib/munqidh-routing.ts';

const env=process.env;
function assert(ok,message){ if(!ok) throw new Error(message); }
assert(env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.GITHUB_REF==='refs/heads/Staging-shooter' &&
  env.GITHUB_REPOSITORY==='Alshomeli/Shooter_academylast','Staging workflow only');
const expectedRoles={MANAGER:"manager",ACCOUNTANT:"accountant",COACH:"coach",COACH_B:"coach",GOALKEEPER:"coach",ASSISTANT:"coach",RECEPTIONIST:"receptionist"};
const expectedSubjects={"MANAGER":"a724c0aa-a2ec-4b3f-91b9-509eb3252374","ACCOUNTANT":"ec52b3f0-3872-418b-bf23-76b24212e85d","COACH":"f51fd163-80b3-4eec-b06c-765413703c90","COACH_B":"20204f80-061a-4a87-942e-fb01b431bf6d","GOALKEEPER":"3ced5d54-9ba2-4fa2-a6c5-5cc9204c2fd0","ASSISTANT":"2866bed5-bb97-4466-b9bd-89826c6c17f2","RECEPTIONIST":"f27af6c4-6714-48e8-91d7-0b8d28f8cf65"};
const project="https://isqsnmtfdsmokbzvktkc.supabase.co";
const emails={MANAGER:"qa139-manager@example.invalid",ACCOUNTANT:"qa139-accountant@example.invalid",COACH:"qa139-coach-a@example.invalid",COACH_B:"qa139-coach-b@example.invalid",GOALKEEPER:"qa139-goalkeeper@example.inval",ASSISTANT:"qa139-assistant@example.invalid",RECEPTIONIST:"qa139-receptionist@example.invalid"};
function testIdentity(token,role){
  const payload=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString());
  assert(payload.sub===expectedSubjects[role],role+" wrong fixture identity");
  assert(payload.iss==="https://isqsnmtfdsmokbzvktkc.supabase.co/auth/v1",role+" wrong test issuer");
  assert(payload.exp>Date.now()/1000,role+" expired test session");
}

const key=env.SHOOTER_TEST_PUBLISHABLE_KEY;
assert(key?.startsWith('sb_publishable_'),'Missing test publishable key');
const profiles=Object.keys(expectedSubjects);
assert(profiles.length===7 && profiles.every(r=>/^qa139-[a-z-]+@example\.inval(?:id)?$/.test(emails[r]) &&
  expectedRoles[r] && env['SHOOTER_TEST_'+r+'_PASSWORD']),'Missing fixture configuration');

const questions={
  manager:['كم إجمالي اللاعبين؟','players'],
  coach:['شنو تدريبات الفريق؟','training'],
  accountant:['ما مجموع الاشتراكات غير المسددة؟','financial'],
  receptionist:['أعطني ملخص التشغيل','operations']
};
async function invoke(token,persona,question){
  const res=await fetch(project+'/functions/v1/ai-management-assistant',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({persona,question,lang:'ar',research:false})
  });
  return {status:res.status,data:await res.json()};
}
async function run(role,state){
  const client=createClient(project,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:(input,init)=>fetch(input,{...init,redirect:"error",signal:AbortSignal.timeout(20000)})}});
  const {data,error}=await client.auth.signInWithPassword({email:emails[role],password:env['SHOOTER_TEST_'+role+'_PASSWORD']});
  assert(!error && data.session,'login');
  try {
    state.step='fixture identity';
    const token=data.session.access_token;
    testIdentity(token,role);
    assert(data.user.id===expectedSubjects[role],'identity');
    const staff=expectedRoles[role];
    if(staff!=='manager'){
      state.step='role denial';
      const denied=await invoke(token,staff==='accountant'?'training':'financial','ملخص');
      assert(denied.status===403 && denied.data.error==='insufficient_role','denial');
    }else{
      for(const [q,marker] of [['كم عدد المدربين؟','المدربون المسجلون'],['شنو الفئات الموجودة؟','الفرق المسجلة']]){
        state.step='local directory';
        const local=await invoke(token,'operations',q);
        assert(local.status===200 && local.data.provider==='local' && local.data.reply?.includes(marker),'directory');
      }
    }
    state.step='Arabic route';
    const [question,expected]=questions[staff];
    const route=resolveMunqidhQuestion(staff,question);
    assert(route.persona===expected && !route.localReply,'route');
    state.step='live call';
    const result=await invoke(token,route.persona,route.prompt);
    state.step='provider HTTP '+result.status;
    assert(result.status===200 && result.data.provider==='gemini' && !result.data.fallbackReason,'provider');
    state.step='complete Arabic response';
    const reply=result.data.reply;
    assert(typeof reply==='string' && /[ء-ي]/u.test(reply) && !reply.includes('الإجابة غير مكتملة'),'reply');
  } finally {
    const previous=state.step;
    state.step='session cleanup';
    const result=await client.auth.signOut({scope:'local'});
    assert(!result.error,'cleanup');
    state.step=previous;
  }
}
for(const role of profiles){
  const state={step:'login'};
  try{await run(role,state);console.log('PASS',role,'Gemini and session cleanup');}
  catch{console.error('FAIL',role,state.step);process.exitCode=1;}
}
