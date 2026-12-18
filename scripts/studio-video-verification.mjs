// Trusted staging operator only. No public HTTP listener and no token passed to the media process.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const shooterTestRef = 'isqsnmtfdsmokbzvktkc';
const origin = `https://${shooterTestRef}.supabase.co`;

export function requireShooterTestProject(expectedRef) {
  if (expectedRef !== shooterTestRef) throw Error('unexpected_verifier_project');
  return expectedRef;
}
const maxBytes = 20 * 1024 * 1024;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

async function readBounded(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) throw Error('media_unavailable');
  const reader = response.body.getReader();
  try {
    const chunks=[]; let size=0;
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>maxBytes) throw Error('media_too_large');
      chunks.push(value);
    }
    return Buffer.concat(chunks,size);
  } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}

export async function verifyDraft(id, key, inspect, fetcher=fetch) {
  if (!uuid.test(id) || !key) throw Error('invalid_verifier_configuration');
  const headers={apikey:key,Authorization:'Bearer '+key};
  const request=(path,options={})=>fetcher(origin+path,{...options,headers:{...headers,...options.headers},redirect:'error',signal:AbortSignal.timeout(15000)});
  const rpc=async (name,body)=>{
    const r=await request('/rest/v1/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if (!r.ok) throw Error('verification_rpc_failed');
    return await r.json();
  };
  const rows=await rpc('get_studio_video_verification_target',{p_draft:id});
  if (!Array.isArray(rows)||rows.length!==1) throw Error('draft_or_video_not_found');
  const t=rows[0];
  if (!Number.isSafeInteger(t.draft_version)||t.draft_version<1||!uuid.test(t.object_id)||typeof t.object_version!=='string'||!t.object_version.trim()
      ||typeof t.path!=='string'||t.path.length>512) throw Error('invalid_verification_target');
  const parts=t.path.split('/');
  if (!t.path.endsWith('.mp4')||parts.some(p=>!p||p==='.'||p==='..'||!/^[a-zA-Z0-9._-]+$/.test(p))) throw Error('invalid_verification_target');
  const media=await readBounded(await request('/storage/v1/object/authenticated/academy-content/'+parts.map(encodeURIComponent).join('/')));
  const ms=await inspect(media);
  if (!Number.isInteger(ms)||ms<1||ms>45000) throw Error('video_not_verified');
  const recorded=await rpc('record_studio_video_verification',{
    p_draft:id,p_draft_version:t.draft_version,p_object:t.object_id,p_object_version:t.object_version,p_duration_ms:ms
  });
  if (recorded!==true) throw Error('draft_or_file_changed');
  return ms;
}

export function inspectIsolated(bytes) {
  return new Promise((resolve,reject)=>{
    const child=spawn('docker',['run','--rm','-i','--pull=never','--network','none','--read-only','--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=32m','--memory','256m','--cpus','1','--pids-limit','32','--cap-drop','ALL','--security-opt','no-new-privileges','local-studio-video-proof'],
      {stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,HOME:process.env.HOME}});
    let out='';
    const fail=()=>reject(Error('video_not_verified'));
    const timer=setTimeout(()=>{child.kill('SIGKILL');fail();},13000);
    child.stdin.on('error',()=>{});
    child.stdout.on('data',chunk=>{out+=chunk;if(out.length>1024){child.kill('SIGKILL');fail();}});
    child.on('error',()=>{clearTimeout(timer);fail();});
    child.on('close',status=>{clearTimeout(timer);try{
      const r=JSON.parse(out);
      if(status!==0||r.ok!==true) return fail();
      resolve(r.durationMs);
    }catch{fail();}});
    child.stdin.end(bytes);
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    requireShooterTestProject(process.env.SHOOTER_TEST_STUDIO_PROJECT_REF);
    const durationMs=await verifyDraft(process.argv[2]??'',process.env.SHOOTER_TEST_STUDIO_VERIFIER_KEY,inspectIsolated);
    console.log(JSON.stringify({ok:true,durationMs}));
  } catch {
    console.error(JSON.stringify({ok:false,code:'video_not_verified'}));
    process.exitCode=1;
  }
}
