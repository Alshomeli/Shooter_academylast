// Disposable Supabase integration only: no hosted project or credentials.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { verifyDraft, inspectIsolated, requireShooterTestProject } from '../scripts/studio-video-verification.mjs';

assert.throws(() => requireShooterTestProject(), /unexpected_verifier_project/);
assert.throws(() => requireShooterTestProject('wrong-project'), /unexpected_verifier_project/);
assert.equal(requireShooterTestProject('isqsnmtfdsmokbzvktkc'), 'isqsnmtfdsmokbzvktkc');

const local = process.env.STUDIO_LOCAL_API;
assert.equal(local, 'http://127.0.0.1:54321', 'Only the disposable local API is allowed');
assert.ok(process.env.STUDIO_LOCAL_ADMIN && process.env.STUDIO_LOCAL_ANON);
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(local, process.env.STUDIO_LOCAL_ADMIN, options);
const client = createClient(local, process.env.STUDIO_LOCAL_ANON, options);
const q = sql => execFileSync('psql', ['-X','-h','127.0.0.1','-p','54322','-U','postgres','-d','postgres','-qAt','-v','ON_ERROR_STOP=1'],
  { input: sql, encoding: 'utf8', env: { PATH: process.env.PATH, PGPASSWORD: 'postgres', PGCONNECT_TIMEOUT: '5' }, timeout: 15000 }).trim();
const lit = v => "'" + String(v).replaceAll("'", "''") + "'";
function check(result, label) {
  if (result.error) throw new Error(label + ': ' + (result.error.code ?? result.error.status ?? result.error.message));
  return result.data;
}
const dir = mkdtempSync(join(tmpdir(),'studio-storage-fixtures-'));
function fixture(seconds) {
  const target = join(dir, seconds + '.mp4');
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=navy:s=32x32:r=10','-t',String(seconds),'-c:v','libx264','-pix_fmt','yuv420p',target],{ timeout: 10000 });
  return readFileSync(target);
}
try {
  assert.equal(q("select enabled from internal.studio_video_enforcement where singleton"),'f');
  q('update internal.studio_video_enforcement set enabled=true where singleton');
  const email = 'studio-' + randomUUID() + '@example.com';
  const password = 'Test!' + randomUUID();
  const actor = check(await admin.auth.admin.createUser({ email, password, email_confirm: true }), 'Synthetic account');
  check(await admin.from('staff').insert({ id:'studio-'+randomUUID(), user_id:actor.user.id, name:'Synthetic Studio Manager', email, role:'manager', status:'active', joined_date:'2026-12-17' }), 'Synthetic manager assignment');
  check(await client.auth.signInWithPassword({email,password}), 'Synthetic manager login');
  async function prepare(seconds) {
    const path=randomUUID()+'.mp4', id=randomUUID();
    check(await client.storage.from('academy-content').upload(path,fixture(seconds),{contentType:'video/mp4',upsert:false}),'Upload synthetic video');
    const draft=check(await client.from('academy_content_drafts').insert({id,kind:'video',payload:{title:'Synthetic clip',video_path:path}}).select('id,version').single(),'Save synthetic draft');
    return {path,...draft};
  }
  const localFetch=(url, init)=>{
    const remote = new URL(url);
    assert.equal(remote.origin, 'https://isqsnmtfdsmokbzvktkc.supabase.co');
    return fetch(local+remote.pathname,{...init,redirect:'error'});
  };
  const verify=draft=>verifyDraft(draft.id,process.env.STUDIO_LOCAL_ADMIN,inspectIsolated,localFetch);
  const publish = d => client.rpc('publish_academy_content',{content_id:d.id,expected_version:d.version,visible:true});
  const long=await prepare(46);
  await assert.rejects(verify(long),/video_not_verified/);
  assert.equal((await publish(long)).error?.code,'55000');
  console.log('PASS: real disposable Storage handled fixture; worker refused 46 seconds and RPC refused publication');
  const good=await prepare(45);
  assert.equal((await publish(good)).error?.code,'55000');
  const blocked=await client.rpc('record_studio_video_verification',{p_draft:good.id,p_draft_version:good.version,p_object:randomUUID(),p_object_version:'fixture',p_duration_ms:45000});
  assert.ok(blocked.error, 'browser cannot issue an attestation');
  assert.equal(await verify(good),45000);
  check(await publish(good),'Publish verified fixture in disposable database');
  const publicItem=check(await client.from('academy_content_public').select('id').eq('id',good.id).single(),'Read disposable snapshot');
  assert.equal(publicItem.id,good.id);
  check(await client.rpc('publish_academy_content',{content_id:good.id,expected_version:good.version+1,visible:false}),'Unpublish disposable fixture');
  const hidden=check(await client.from('academy_content_public').select('id').eq('id',good.id),'Snapshot after unpublishing');
  assert.deepEqual(hidden,[]);
  check(await publish({...good,version:good.version+2}),'Republish the identical verified clip without running the worker again');
  const changed=check(await client.from('academy_content_drafts').update({
    payload:{title:'Replacement clip', video_path:long.path}
  }).eq('id',good.id).select('id,version').single(),'Replace draft with a different clip');
  assert.equal((await publish(changed)).error?.code,'55000','Replacement requires its own proof');
  console.log('PASS: exactly 45 seconds was verified from private Storage and published only in the disposable database');
} finally { rmSync(dir,{recursive:true,force:true}); }
