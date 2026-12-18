import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyDraft} from '../scripts/studio-video-verification.mjs';
const id='10000000-0000-4000-8000-000000000001';
const target={path:'videos/qa.mp4',draft_version:2,object_id:'20000000-0000-4000-8000-000000000001',object_version:'v1'};
function mock({path=target.path,record=true,media=Uint8Array.of(1,2,3)}={}) {
  const calls=[];
  return {calls,fetcher:async (url,init)=>{
    assert.equal(new URL(url).origin,'https://isqsnmtfdsmokbzvktkc.supabase.co');
    assert.equal(init.redirect,'error');
    calls.push([new URL(url).pathname,init.body&&JSON.parse(init.body)]);
    if(calls.length===1)return Response.json([{...target,path}]);
    if(calls.length===2)return new Response(media);
    return Response.json(record);
  }};
}
test('records the probed object and draft version, not a client duration',async()=>{
  const m=mock();
  assert.equal(await verifyDraft(id,'dummy',async bytes=>{assert.equal(bytes.length,3);return 45000},m.fetcher),45000);
  assert.deepEqual(m.calls[2][1],{p_draft:id,p_draft_version:2,p_object:target.object_id,p_object_version:'v1',p_duration_ms:45000});
});
test('a rejected video is not recorded',async()=>{
  const m=mock();
  await assert.rejects(verifyDraft(id,'dummy',async()=>46000,m.fetcher),/video_not_verified/);
  assert.equal(m.calls.length,2);
});
test('a stale draft or object does not report success',async()=>{
  await assert.rejects(verifyDraft(id,'dummy',async()=>3000,mock({record:false}).fetcher),/draft_or_file_changed/);
});
test('refuses paths outside the approved media format without downloading',async()=>{
  const m=mock({path:'video/cover.jpg'});
  await assert.rejects(verifyDraft(id,'dummy',async()=>1,m.fetcher),/invalid_verification_target/);
  assert.equal(m.calls.length,1);
});
test('over-limit media is not inspected or recorded',async()=>{
  const m=mock({media:new Uint8Array(20*1024*1024+1)});
  await assert.rejects(verifyDraft(id,'dummy',async()=>{throw Error('must not inspect')},m.fetcher),/media_too_large/);
  assert.equal(m.calls.length,2);
});
