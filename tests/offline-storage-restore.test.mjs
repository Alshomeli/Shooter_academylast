import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restore } from '../scripts/restore-storage.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
test('offline storage recovery checks the receipt, GCM tag, path, content and exclusive output', async t=>{
  const root=mkdtempSync(join(tmpdir(),'storage-fixture-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const folder=join(root,'fixture'), keyFile=join(root,'test-key'), output=join(root,'recovered');
  mkdirSync(folder);
  const key=randomBytes(32), content=randomBytes(640);
  writeFileSync(keyFile,key.toString('hex'),{mode:0o600});
  const aes=await webcrypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);
  async function encode(path,hash=sha(content)){
    const meta=Buffer.from(JSON.stringify({bucket:'docs',path,size:content.length,sha256:hash}));
    const length=Buffer.alloc(4);
    length.writeUInt32BE(meta.length);
    const iv=randomBytes(12);
    const sealed=await webcrypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:Buffer.from('fixture/001.bin')},aes,Buffer.concat([length,meta,content]));
    const bytes=Buffer.concat([iv,Buffer.from(sealed)]);
    writeFileSync(join(folder,'001.bin'),bytes);
    return sha(sha(bytes));
  }
  const receipt=await encode('team/اختبار.pdf');
  assert.deepEqual(restore(folder,keyFile,receipt),{verified:1,bytes:640,extracted:false});
  assert.throws(()=>restore(folder,keyFile,'0'.repeat(64),output));
  writeFileSync(keyFile,randomBytes(32).toString('hex'));
  assert.throws(()=>restore(folder,keyFile,receipt,output));
  assert.equal(existsSync(output),false);
  writeFileSync(keyFile,key.toString('hex'));
  restore(folder,keyFile,receipt,output);
  assert.deepEqual(readFileSync(join(output,'docs','team','اختبار.pdf')),content);
  assert.throws(()=>restore(folder,keyFile,receipt,output));
  const unsafe=await encode('../outside');
  assert.throws(()=>restore(folder,keyFile,unsafe),/Unsafe/);
  const bad=await encode('file','0'.repeat(64));
  assert.throws(()=>restore(folder,keyFile,bad),/verification failed/);
});
