import {createClient} from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const url='https://isqsnmtfdsmokbzvktkc.supabase.co';
const key=process.env.SHOOTER_TEST_PUBLISHABLE_KEY;
assert(key,'Missing test publishable key');
const fixtures={
  MANAGER:{email:'qa172-delete-manager@example.invalid',id:'52a22c23-73ac-40d8-9133-d8fe04fbd9fb'},
  COACH:{email:'qa139-coach-a@example.invalid',id:'f51fd163-80b3-4eec-b06c-765413703c90'},
};
async function login(role){
  const token=process.env['SHOOTER_TEST_'+role+'_TOKEN'];
  if(token){
    const payload=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
    assert(payload.sub===fixtures[role].id,'Unexpected '+role+' fixture identity');
    assert(payload.iss===url+'/auth/v1','Unexpected '+role+' fixture issuer');
    assert(payload.exp>Date.now()/1000,'Expired '+role+' test session');
    const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await client.auth.setSession({access_token:token,refresh_token:''});
    assert(!error&&data.session?.access_token,'Invalid '+role+' test session');
    console.log('PASS '+role+' test session and fixture identity');
    return {client,token};
  }
  const password=process.env['SHOOTER_TEST_'+role+'_PASSWORD'];
  assert(password,'Missing '+role+' test password');
  const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await client.auth.signInWithPassword({email:fixtures[role].email,password});
  if(error?.code==='invalid_credentials'){
    throw new Error(`${role} authentication failed for ${fixtures[role].email}: HTTP ${error.status ?? 'unknown'} — invalid_credentials. Verify the GitHub Actions secret ${role==='MANAGER' ? 'SHOOTER_TEST_QA172_MANAGER_PASSWORD' : 'SHOOTER_TEST_COACH_PASSWORD'} is the current password for this fixture account.`);
  }
  assert(!error,`${role} authentication failed: HTTP ${error?.status ?? 'unknown'} — ${error?.code ?? 'unknown'}`);
  assert(data.user?.id===fixtures[role].id,'Unexpected '+role+' fixture identity');
  assert(data.session?.access_token,'Missing '+role+' session');
  console.log('PASS '+role+' authentication and fixture identity');
  return {client,token:data.session.access_token};
}
const manager=await login('MANAGER'),coach=await login('COACH');
const id=randomUUID(),player='qa139-p1',name='qa172-'+id+'.pdf',path=player+'/'+name;
const bucket=manager.client.storage.from('player-documents');
let uploaded=false,registered=false;
async function remove(token){
  const r=await fetch(url+'/functions/v1/delete-player-file',{method:'POST',redirect:'error',headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({documentId:id}),signal:AbortSignal.timeout(20000)});
  return {status:r.status,body:await r.json()};
}
try{
  const anon=await fetch(url+'/functions/v1/delete-player-file',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({documentId:id}),redirect:'error'});
  assert.equal(anon.status,401);
  console.log('PASS anonymous rejection');
  const blob=new Blob(['%PDF-1.4\n% synthetic QA document\n%%EOF'],{type:'application/pdf'});
  const up=await bucket.upload(path,blob,{upsert:false,contentType:'application/pdf'});
  assert(!up.error,'Fixture upload failed');uploaded=true;
  const row=await manager.client.from('player_documents').insert({id,player_id:player,file_name:name,file_path:path,file_type:'application/pdf',file_category:'document',file_size:blob.size});
  assert(!row.error,'Fixture metadata insert failed');registered=true;
  const denied=await remove(coach.token);assert.equal(denied.status,403);
  const before=await manager.client.from('player_documents').select('id').eq('id',id).single();
  assert(!before.error&&before.data.id===id,'Denied request changed metadata');
  assert(!(await bucket.download(path)).error,'Denied request changed object');
  console.log('PASS coach denial preserves file and row');
  const ok=await remove(manager.token);assert.equal(ok.status,200);assert.equal(ok.body.success,true);
  const after=await manager.client.from('player_documents').select('id').eq('id',id).maybeSingle();
  assert(!after.error&&after.data===null,'Metadata not deleted');
  const listing=await bucket.list(player,{search:name});
  assert(!listing.error&&!listing.data.some(x=>x.name===name),'Object absence not confirmed');
  // CDN invalidation may lag the authoritative storage listing by up to 60s.
  const deadline=Date.now()+75000;
  let missing;
  do {
    missing=await bucket.download(path);
    if(missing.error){
      const error=missing.error;
      assert([error.statusCode,error.status,error.code].some(v=>String(v)==='404') || /^(object |file )?not found$/i.test(error.message||''),
        'Download failed for a reason other than object absence');
      break;
    }
    if(Date.now()>=deadline) break;
    await new Promise(resolve=>setTimeout(resolve,5000));
  } while(true);
  assert(missing.error,'Object still downloadable after CDN invalidation window');
  registered=false;uploaded=false;
  console.log('PASS manager deletes exact synthetic object and metadata');

 // Explicitly authorized legacy test fixture; never target production.
 const legacyId='f1749e0b-5d84-4014-a447-44fe65650bca';
 const legacyPlayer='player-8b43bfa0-e7cb-4edb-99cf-7727e34472d7';
 const legacyPath='applications/8ae44a74-6122-427e-8540-b6add1bdfb33/b95b9e54-9a97-4e37-ad3a-4001264c681b/c7266b34-e7b1-4494-a6df-864c45893f8a.webp';
 const legacy=await manager.client.from('player_documents').select('id,player_id,file_path').eq('id',legacyId).single();
 assert(!legacy.error && legacy.data.player_id===legacyPlayer && legacy.data.file_path===legacyPath,'Legacy fixture mismatch; abort');
 assert(!(await bucket.download(legacyPath)).error,'Legacy download failed');
 console.log('PASS legacy fixture download');
 const response=await fetch(url+'/functions/v1/delete-player-file',{method:'POST',redirect:'error',headers:{apikey:key,Authorization:'Bearer '+manager.token,'Content-Type':'application/json'},body:JSON.stringify({documentId:legacyId}),signal:AbortSignal.timeout(20000)});
 assert.equal(response.status,200);assert.equal((await response.json()).success,true);
 const remaining=await manager.client.from('player_documents').select('id').eq('id',legacyId).maybeSingle();
 assert(!remaining.error&&remaining.data===null,'Legacy metadata remains');
 const folder=legacyPath.slice(0,legacyPath.lastIndexOf('/')),filename=legacyPath.split('/').pop();
 const objects=await bucket.list(folder,{search:filename});
 assert(!objects.error&&!objects.data.some(x=>x.name===filename),'Legacy object remains');
 console.log('PASS legacy object and metadata deletion');

}finally{
  if(registered){const r=await remove(manager.token);assert(r.status===200||r.status===404,'Fixture cleanup failed');}
  else if(uploaded){const r=await bucket.remove([path]);assert(!r.error,'Fixture cleanup failed');}
  await manager.client.auth.signOut();await coach.client.auth.signOut();
}
