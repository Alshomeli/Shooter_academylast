// Offline only. The key file contains a 64-character hexadecimal AES key.
// node restore-storage.mjs <archive-folder> <key-file> <archive-sha256> [new-output-folder]
// The archive folder must have the original bucket name. Omit output to verify.
import { createDecipheriv, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const validHex = value => /^[a-f0-9]{64}$/i.test(value);
function check(ok, message) {
  if (!ok) throw Error(message);
}

function unpack(blob, key, label) {
  check(blob.length > 32, 'Incomplete envelope');
  const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0,12));
  cipher.setAAD(Buffer.from(label));
  cipher.setAuthTag(blob.subarray(-16));
  const plain = Buffer.concat([cipher.update(blob.subarray(12,-16)), cipher.final()]);
  const end = 4 + plain.readUInt32BE(0);
  check(end <= plain.length, 'Invalid metadata size');
  const meta = JSON.parse(plain.toString('utf8',4,end));
  const data = plain.subarray(end);
  check(data.length === meta.size && sha(data) === meta.sha256, 'File verification failed');
  check(typeof meta.bucket === 'string' && !meta.bucket.includes('/') && typeof meta.path === 'string', 'Invalid path');
  const parts = [meta.bucket,...meta.path.split('/')];
  for (const part of parts) {
    check(part && part !== '.' && part !== '..' && !/[\\:\x00-\x1f]/.test(part), 'Unsafe file path');
  }
  return {parts,data};
}

export function restore(folder, keyFile, expected, output) {
  check(folder && keyFile && validHex(expected), 'Expected archive folder, key file and SHA-256 receipt');
  const bucket = basename(resolve(folder));
  const entries = readdirSync(folder,{withFileTypes:true}).filter(e=>e.name.endsWith('.bin'))
    .sort((a,b)=>a.name.localeCompare(b.name));
  check(entries.length > 0 && entries.every((e,i)=>e.isFile() && e.name===String(i+1).padStart(3,'0')+'.bin'), 'Missing or invalid archive entries');
  const proofs = entries.map(e=>sha(readFileSync(join(folder,e.name))));
  check(sha(proofs.join('')) === expected.toLowerCase(), 'Archive receipt mismatch');
  const secret = readFileSync(keyFile,'utf8').trim();
  check(validHex(secret),'Invalid key format');
  const key = Buffer.from(secret,'hex');
  const paths = new Set();
  let bytes = 0;
  function read(i) {
    const name = entries[i].name;
    const blob = readFileSync(join(folder,name));
    check(sha(blob) === proofs[i], 'Archive changed during verification');
    return unpack(blob,key,bucket+'/'+name);
  }
  try {
    // Authenticate every item before creating any output.
    for (const i of entries.keys()) {
      const {parts,data} = read(i);
      const path = parts.join('/');
      check(!paths.has(path), 'Duplicate file');
      paths.add(path);
      bytes += data.length;
    }
    if (output) {
      mkdirSync(output,{mode:0o700});
      for (const i of entries.keys()) {
        const {parts,data} = read(i);
        const file = join(output,...parts);
        mkdirSync(dirname(file),{recursive:true,mode:0o700});
        writeFileSync(file,data,{flag:'wx',mode:0o600});
      }
    }
    return {verified:entries.length,bytes,extracted:Boolean(output)};
  } finally { key.fill(0); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(restore(...process.argv.slice(2))); }
  catch {
    console.error('Restore stopped. Check the archive name, numbered files, key file and receipt. Output requires a new folder.');
    process.exitCode = 1;
  }
}
