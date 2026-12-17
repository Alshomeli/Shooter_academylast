import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import {chromium} from 'playwright';

const project='isqsnmtfdsmokbzvktkc';
const backend='https://'+project+'.supabase.co';
const origin='http://127.0.0.1:4173';
const expectedSubject='52a22c23-73ac-40d8-9133-d8fe04fbd9fb';
assert.equal(process.env.GITHUB_REF,'refs/heads/Staging-shooter');
const key=process.env.SHOOTER_TEST_PUBLISHABLE_KEY,password=process.env.SHOOTER_TEST_MANAGER_PASSWORD;
assert.ok(key&&password,'Shooter test manager credentials unavailable');
const {SHOOTER_TEST_MANAGER_PASSWORD: _pw, ...serverEnv}=process.env;
const api=createClient(backend,key,{auth:{persistSession:false,autoRefreshToken:false}});
let browser,app,session;
try {
  const login=await api.auth.signInWithPassword({email:'qa172-delete-manager@example.invalid',password});
  if(login.error){const code=String(login.error.code??'unknown');throw new Error('Test authentication: '+(/^[a-z_]{1,48}$/.test(code)?code:'unknown')+' (HTTP '+(Number(login.error.status)||0)+')');}
  assert.equal(login.data.user?.id,expectedSubject,'Signed in account did not match the configured test manager');
  session=login.data.session;
  const staff=await api.from('staff').select('role,status').eq('user_id',expectedSubject).maybeSingle();
  assert.equal(staff.data?.role,'manager','Test role is not manager');
  assert.equal(staff.data?.status,'active');
  console.log('Verified signed-in synthetic manager on Shooter test');
  app=spawn('node',['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4173','--strictPort'],{env:{...serverEnv,VITE_SUPABASE_URL:backend,VITE_SUPABASE_ANON_KEY:key,VITE_ENABLE_FAMILY_RECEIPTS:'false'},stdio:'ignore'});
  for(let i=0;i<100;i++){try {if((await fetch(origin)).ok)break;}catch{}if(i===99)throw new Error('Preview did not start');await new Promise(r=>setTimeout(r,150))}
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:390,height:844},locale:'ar-BH'});
  await page.addInitScript(({key,session})=>localStorage.setItem(key,JSON.stringify(session)),{key:'sb-'+project+'-auth-token',session});
  let writeAttempt=false;
  await page.route(backend+'/**',async route=>{
    const req=route.request(), method=req.method(),path=new URL(req.url()).pathname;
    if(!['GET','HEAD','OPTIONS'].includes(method)&&(/\/rest\/v1\/academy_content_/.test(path)||/\/rest\/v1\/rpc\/(publish_academy_content|set_academy_content_archived)/.test(path)||/\/storage\/v1\/object\/?/.test(path))){
      writeAttempt=true;return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin+'/?tab=site-content&lang=ar',{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:/استوديو شوتر|Shooter Studio/}).waitFor({timeout:35000});
  console.log('Studio opened at 390 px as the authenticated manager');
  await page.getByRole('button',{name:/عن الأكاديمية|About the academy/}).click();
  if(!(await page.getByRole('button',{name:/حفظ المسودة|Save draft/,exact:true}).count())){
    await page.getByRole('button',{name:/إضافة محتوى|Add content/,exact:true}).click();
  }
  const title=page.getByRole('textbox',{name:/عنوان القسم|Section title/}).first();
  await title.fill('مسودة استوديو تجريبية');
  await page.getByRole('button',{name:/عن الأكاديمية|About the academy/}).getByText('مسودة استوديو تجريبية',{exact:true}).waitFor();
  await page.getByRole('button',{name:/كمبيوتر|Desktop/}).click();
  await page.setViewportSize({width:1200,height:850});
  assert.equal(await page.getByRole('button',{name:/كمبيوتر|Desktop/}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:/سلة المسودات|Draft trash/}).click();
  assert.equal(await page.getByRole('button',{name:/سلة المسودات|Draft trash/}).getAttribute('aria-expanded'),'true');
  assert.equal(writeAttempt,false,'Preview attempted a blocked content write');
  console.log('Unsaved edit reflected in preview; desktop layout and draft trash opened; no content writes');
} catch(error) {
  console.error('Studio UI check stopped:',String(error?.message).split('\n')[0]);
  process.exitCode=1;
} finally {
  await browser?.close();
  if(session) await api.auth.signOut({scope:'local'}).catch(()=>undefined);
  app?.kill('SIGTERM');
}
