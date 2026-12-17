// Disposable Supabase integration only: no hosted project or credentials.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import worker from './fixtures/studio-video-worker-prototype.cjs';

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
function identity(path) {
  const result = q("select json_build_object('id',id,'version',version) from storage.objects where bucket_id='academy-content' and name=" + lit(path));
  assert.ok(result,'Uploaded object must exist in the disposable catalog');
  const info = JSON.parse(result);
  assert.ok(info.id && info.version, 'Storage must expose a non-null object version');
  return info;
}
const dir = mkdtempSync(join(tmpdir(),'studio-storage-fixtures-'));
function fixture(seconds) {
  const target = join(dir, seconds + '.mp4');
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=navy:s=32x32:r=10','-t',String(seconds),'-c:v','libx264','-pix_fmt','yuv420p',target],{ timeout: 10000 });
  return readFileSync(target);
}
try {
  q(readFileSync(new URL('./fixtures/studio-video-attestation-prototype.sql', import.meta.url), 'utf8'));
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
  async function verify(draft) {
    const before=identity(draft.path);
    const file=check(await client.storage.from('academy-content').download(draft.path),'Download private fixture');
    const duration=await worker.verifyStudioVideo(Buffer.from(await file.arrayBuffer()));
    assert.deepEqual(identity(draft.path),before);
    q('insert into internal.studio_video_attestations values ('+[lit(draft.id),draft.version,lit(before.id),lit(before.version),duration].join(',')+')');
    return duration;
  }
  const publish = d => client.rpc('publish_academy_content',{content_id:d.id,expected_version:d.version,visible:true});
  const long=await prepare(46);
  await assert.rejects(verify(long),/exceeds 45/);
  assert.equal((await publish(long)).error?.code,'55000');
  console.log('PASS: real disposable Storage handled fixture; worker refused 46 seconds and RPC refused publication');
  const good=await prepare(45);
  assert.equal((await publish(good)).error?.code,'55000');
  assert.equal(await verify(good),45000);
  check(await publish(good),'Publish verified fixture in disposable database');
  const publicItem=check(await client.from('academy_content_public').select('id').eq('id',good.id).single(),'Read disposable snapshot');
  assert.equal(publicItem.id,good.id);
  console.log('PASS: exactly 45 seconds was verified from private Storage and published only in the disposable database');
} finally { rmSync(dir,{recursive:true,force:true}); }
