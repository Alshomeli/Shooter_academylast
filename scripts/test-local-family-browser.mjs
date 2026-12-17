import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { configureLocalFamilyPilot } from './local-family-pilot-fixture.mjs';

// This fixture runs ONLY against disposable GitHub Actions Docker Supabase.
// Never accept remote URLs, linked projects, or deployment credentials.
assert.equal(process.env.CI,'true','Only run in isolated GitHub Actions CI');
const output=execFileSync('npx',['--yes','supabase@2','status','-o','env'],{
 encoding:'utf8',env:{...process.env,SUPABASE_ACCESS_TOKEN:''}
});
const settings=Object.fromEntries(output.split(/\r?\n/).map(line=>{
 const i=line.indexOf('=');
 if(i<1)return [null,null];
 return [line.slice(0,i),line.slice(i+1).replace(/^["']|["']$/g,'')];
}).filter(([k])=>k));
const url=settings.API_URL || 'http://127.0.0.1:54321';
assert.match(url,/^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/);
const anon=settings.ANON_KEY || settings.PUBLISHABLE_KEY;
const adminKey=settings.SERVICE_ROLE_KEY || settings.SECRET_KEY;
assert.ok(anon && adminKey,'Local-only Supabase keys missing');
const admin=createClient(url,adminKey,{auth:{persistSession:false,autoRefreshToken:false}});
const token=crypto.randomUUID().slice(0,8);
const periodStart=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bahrain',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const periodEnd=new Date(Date.parse(periodStart+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
const password='Local-' + crypto.randomUUID() + '!9';
async function user(n){
 const email=`family-local-${n}-${token}@example.invalid`;
 const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
 if(error)throw error;
 const client=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
 const result=await client.auth.signInWithPassword({email,password});
 if(result.error)throw result.error;
 assert.equal(result.data.user.id,data.user.id);
 return {client,id:data.user.id,session:result.data.session};
}
const a=await user('parent-a');
const manager=await user('manager');
const parentId='family-parent-'+token;
const playerIds=['family-player-1-'+token,'family-player-2-'+token];
const subIds=['family-sub-1-'+token,'family-sub-2-'+token];
async function insert(table,records){
 const {error}=await admin.from(table).insert(records);
 if(error)throw new Error(table+': '+error.message);
}
await insert('parents',{id:parentId,name:'Local Parent',user_id:a.id,joined_date:'2026-10-01'});
configureLocalFamilyPilot(parentId,true);
const birthTeamId='family-age-'+token;
const coach=await user('coach');
const coachId='family-coach-'+token;
await insert('staff',{id:coachId,name:'Local Coach',email:'family-coach-'+token+'@example.invalid',
 role:'coach',status:'active',joined_date:'2026-01-01',user_id:coach.id});
await insert('teams',{id:birthTeamId,name:'Local 2014/2015',age_group:'U11',status:'active',category_kind:'team',coach_id:coachId});
await insert('players',playerIds.map((id,i)=>({
 id,name:'Local Child '+i,birth_date:'2015-01-01',joined_date:'2026-10-01',parent_id:parentId,team_id:null,status:'inactive',jersey_number:0
})));
await insert('subscriptions',subIds.map((id,i)=>({
 id,player_id:playerIds[i],start_date:periodStart,end_date:periodEnd,status:'unpaid',amount:i===0?26:20
})));
await insert('staff',{id:'family-manager-'+token,name:'Local Manager',email:'family-manager-'+token+'@example.invalid',
 role:'manager',status:'active',joined_date:'2026-01-01',user_id:manager.id});

const other=await user('unrelated');
const base='http://127.0.0.1:4173';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4173','--strictPort'],{
 env:{...process.env,VITE_SUPABASE_URL:url,VITE_SUPABASE_ANON_KEY:anon,VITE_ENABLE_FAMILY_RECEIPTS:'true'},stdio:['ignore','ignore','inherit'],
});
let browser;
try {
 for(let n=0;;n++){ if(n===40) throw Error('Vite did not start'); try{if((await fetch(base+'/tests/family-browser-fixture.html')).ok)break}catch{} await new Promise(r=>setTimeout(r,500)); }
 browser=await chromium.launch({headless:true});
 const errors=[];
 async function open(role,identity){
  const p=await browser.newPage({viewport:role==='parent'?{width:390,height:844}:{width:1280,height:850},reducedMotion:'reduce'});
  p.setDefaultTimeout(12_000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>[base,new URL(url).origin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  await p.addInitScript(({session,storageKey})=>{
   if(location.hostname==='127.0.0.1' && location.port==='4173' && !localStorage.getItem(storageKey)) localStorage.setItem(storageKey,JSON.stringify(session));
  },{session:identity.session,storageKey:'sb-'+new URL(url).hostname.split('.')[0]+'-auth-token'});
  await p.goto(base+'/tests/family-browser-fixture.html?'+new URLSearchParams({role,ids:playerIds.join(',')}));
  return p;
 }
 const pay=()=>({name:'synthetic.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nsynthetic fixture only\n')});
 async function state(){const {data,error}=await admin.from('family_payment_receipts').select('id,status,proof_path,expected_amount').eq('parent_user_id',a.id).single();if(error)throw Error(error.message);return data;}
 async function getSubs(){const {data,error}=await admin.from('subscriptions').select('id,status').in('id',subIds);assert.equal(error,null);assert.equal(data.length,2);return data;}
 // Check the same signed-in family before and after opting in. No upload in this check.
 configureLocalFamilyPilot(parentId,false);
 const closed=await open('parent',a);
 await closed.getByRole('button',{name:'Later',exact:true}).click();
 await closed.getByRole('button',{name:'Skip',exact:true}).click();
 const eligibility=await a.client.rpc('family_receipt_pilot_eligible');
 assert.equal(eligibility.error,null);
 assert.equal(eligibility.data,false);
 assert.equal(await closed.getByRole('button',{name:'Preview shared receipt (beta)'}).count(),0);
 await closed.close();
 configureLocalFamilyPilot(parentId,true);
 console.log('PASS preview entry hidden with pilot off for the synthetic family');
 const p=await open('parent',a);
 // The first page may already have completed onboarding for this account.
 const preview=p.getByRole('button',{name:'Preview shared receipt (beta)'});
 const later=p.getByRole('button',{name:'Later',exact:true});
 const skip=p.getByRole('button',{name:'Skip',exact:true});
 for (let i=0;i<3;i++) {
  const first=await Promise.race([
   preview.waitFor({state:'visible'}).then(()=> 'preview'),
   later.waitFor({state:'visible'}).then(()=> 'later'),
   skip.waitFor({state:'visible'}).then(()=> 'skip'),
  ]);
  if(first==='preview') break;
  await (first==='later'?later:skip).click();
 }
 await preview.click();
 await p.getByText('2 subscriptions — 46.000 BHD',{exact:true}).waitFor();
 console.log('PASS preview entry visible after enabling only the synthetic family');
 await p.getByLabel('Transfer date',{exact:true}).fill(periodStart);
 await p.locator('input[type=file]:visible').setInputFiles(pay());
 await p.getByRole('button',{name:'Submit receipt for manager review',exact:true}).click();
 await p.getByText('Receipt sent for manager review.',{exact:true}).waitFor();
 const first=await state(); assert.equal(first.status,'pending'); assert.equal(Number(first.expected_amount),46);
 assert.ok((await getSubs()).every(x=>x.status==='unpaid'));
 assert.equal((await a.client.storage.from('payment-proofs').download(first.proof_path)).error,null);
 assert.ok((await other.client.storage.from('payment-proofs').download(first.proof_path)).error);
 const noManagerReview = await a.client.rpc('review_family_payment_receipt', {
   p_receipt_id: first.id, p_decision: 'needs_info', p_note: 'Synthetic role check',
 });
 assert.match(noManagerReview.error?.message || '', /manager/i, 'A parent cannot run manager review');
 assert.equal((await state()).status, 'pending');
 const noForeignCorrection = await other.client.rpc('resubmit_family_payment_receipt', {
   p_receipt_id: first.id, p_proof_path: first.proof_path, p_transfer_date: periodStart,
 });
 assert.ok(noForeignCorrection.error, 'Unrelated parent cannot change this receipt');
 assert.equal((await state()).status, 'pending');
 console.log('PASS parent role cannot review and unrelated parent cannot correct a receipt');

 console.log('PASS browser parent upload reached real private Supabase; both subscriptions still unpaid before review');
 configureLocalFamilyPilot(parentId,false);
 const managerPage=await open('manager',manager);
 const proofs=()=>managerPage.getByRole('button',{name:/Payment proofs/}).click();
 await proofs();
 const card=managerPage.getByText('Family receipt — 46.000 BHD',{exact:true}).locator('..');
 await card.waitFor();
 assert.equal(await card.count(),1,'Unique synthetic receipt card');
 const requestFor=(name)=>managerPage.waitForRequest(req=>new URL(req.url()).pathname==='/rest/v1/rpc/'+name && req.method()==='POST');
 await card.getByLabel('Family receipt review reason').fill('Please upload a clearer synthetic receipt');
 const [reviewRequest]=await Promise.all([requestFor('review_family_payment_receipt'),card.getByRole('button',{name:'Request correction',exact:true}).click()]);
 assert.equal(reviewRequest.postDataJSON().p_receipt_id, first.id);
 await card.getByText(/· needs_info/).waitFor();
 assert.equal((await state()).status,'needs_info');
 await p.reload();
 await p.getByRole('button',{name:'Upload a correction for this receipt'}).click();
 await p.getByLabel('Transfer date',{exact:true}).fill(periodStart);
 await p.locator('input[type=file]:visible').setInputFiles(pay());
 await p.getByRole('button',{name:'Resubmit receipt correction',exact:true}).click();
 await p.getByText('Receipt sent for manager review.',{exact:true}).waitFor();
 const revised=await state();assert.equal(revised.id,first.id);assert.equal(revised.status,'pending');assert.notEqual(revised.proof_path,first.proof_path);
 await managerPage.reload();await proofs();
 await card.getByLabel('Bank-verified amount').fill('44');
 await card.getByRole('button',{name:'Approve verified transfer',exact:true}).click();
 await managerPage.getByRole('alert').waitFor();
 assert.ok((await getSubs()).every(x=>x.status==='unpaid'));
 await card.getByLabel('Bank-verified amount').fill('46');
 const [approvalRequest]=await Promise.all([requestFor('approve_family_payment_receipt'),card.getByRole('button',{name:'Approve verified transfer',exact:true}).click()]);
 assert.equal(approvalRequest.postDataJSON().p_receipt_id, first.id);
 await card.getByText(/· approved/).waitFor();
 assert.equal(await card.getByRole('button',{name:'Approve verified transfer',exact:true}).count(),0);
 assert.ok((await getSubs()).every(x=>x.status==='paid'));
 const tx=await admin.from('transactions').select('subscription_id,amount').in('subscription_id',subIds);
 assert.equal(tx.error,null);assert.equal(tx.data.length,2);assert.equal(new Set(tx.data.map(x=>x.subscription_id)).size,2);
 assert.equal(tx.data.reduce((sum,x)=>sum+Number(x.amount),0),46);
 const active=await admin.from('players').select('id,status,team_id').in('id',playerIds);
 assert.equal(active.error,null);assert.equal(active.data.length,2);assert.ok(active.data.every(x=>x.status==='active'&&x.team_id===birthTeamId));
 await p.reload();
 await p.getByText('Paid',{exact:true}).first().waitFor();
 await p.getByRole('button',{name:/Local Child 1/}).click();
 await p.getByText('Monthly · 20 BHD',{exact:true}).waitFor();
 await p.getByText('Paid',{exact:true}).first().waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS real browser + local Supabase: same receipt corrected, wrong bank amount blocked, both siblings active and paid, distinct ledger lines, no production');
} catch (error) {
 for (const context of browser?.contexts() ?? []) for (const page of context.pages()) {
  const alerts = await page.getByRole('alert').allTextContents().catch(()=>[]);
  const dialogs = await page.getByRole('dialog').allTextContents().catch(()=>[]);
  console.error('Local fixture UI:', JSON.stringify({alerts,dialogs}).slice(0,900));
 }
 throw error;
} finally {await browser?.close();server.kill();}
