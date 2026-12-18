import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateContentFile } from '../src/lib/studio-media.ts';
const header = Uint8Array.of(0,0,0,16,102,116,121,112,109,112,52,50,0,0,0,0);
const clip=(type, bytes=header)=>new File([bytes],'sample.mp4',{type});
for (const type of ['video/mp4','application/octet-stream','']) {
  test('valid short MP4: '+(type||'empty MIME'),()=>validateContentFile(clip(type),true,async()=>15.7));
}
test('generic payload still needs a real video signature and playable metadata',async()=>{
  await assert.rejects(validateContentFile(clip('',new Uint8Array(16)),true,async()=>1),/لا يطابق/);
  await assert.rejects(validateContentFile(clip('application/octet-stream'),true,async()=>NaN),/تعذّر التحقق/);
});
test('still rejects the wrong declared format, overlong and oversized files',async()=>{
  await assert.rejects(validateContentFile(clip('video/quicktime'),true,async()=>1),/غير مدعومة/);
  await assert.rejects(validateContentFile(clip(''),true,async()=>46),/45/);
  await assert.rejects(validateContentFile(new File([header,new Uint8Array(20*1024*1024)],'sample.mp4'),true,async()=>1),/20/);
});
