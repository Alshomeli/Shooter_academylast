// Manual integration proof: requires local ffmpeg and ffprobe; no hosted services.
const { PGlite } = require('@electric-sql/pglite');
const { verifyStudioVideo } = require('./fixtures/studio-video-worker-prototype.cjs');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
async function main() {
  const dir = mkdtempSync(join(tmpdir(),'studio-video-int-'));
  const db = new PGlite();
  try {
    const file = seconds => {
      const out = join(dir, seconds + '.mp4');
      execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c=navy:s=32x32:r=10','-t',String(seconds),'-c:v','libx264','-pix_fmt','yuv420p',out],{timeout:10000});
      return readFileSync(out);
    };
    const short = file(3), edge = file(45), long = file(46);
    assert.equal(await verifyStudioVideo(short), 3000);
    assert.equal(await verifyStudioVideo(edge), 45000);
    await assert.rejects(verifyStudioVideo(long), /exceeds 45/);
    await assert.rejects(verifyStudioVideo(Buffer.from('not a video')));
    console.log('3 s and 45 s accepted; 46 s and invalid file refused');
    await db.exec("create schema internal; create schema storage; create role anon; create role authenticated; create table public.academy_content_drafts(id uuid primary key,kind text,payload jsonb,version integer); create table public.academy_content_public(id uuid primary key,kind text,payload jsonb); create table storage.objects(id uuid,bucket_id text,name text,version text);");
    await db.exec(readFileSync(join(__dirname,'fixtures','studio-video-attestation-prototype.sql'),'utf8'));
    const id='10000000-0000-4000-8000-000000000001', obj='20000000-0000-4000-8000-000000000002';
    const payload={video_path:'fixture.mp4'};
    await db.query("insert into public.academy_content_drafts values($1,'video',$2,1)",[id,payload]);
    await db.query("insert into storage.objects values($1,'academy-content','fixture.mp4','fixture-v1')",[obj]);
    const publish=()=>db.query("insert into public.academy_content_public values($1,'video',$2) on conflict(id) do update set payload=excluded.payload",[id,payload]);
    // The isolated fixture owns both the bytes and their seeded version; a real
    // worker must pin the bytes to the actual immutable object version.
    async function verifyAndRecord(bytes) {
      const durationMs=await verifyStudioVideo(bytes);
      await db.query("insert into internal.studio_video_attestations values($1,1,$2,'fixture-v1',$3)",[id,obj,durationMs]);
    }
    await assert.rejects(verifyAndRecord(long), /exceeds 45/);
    await assert.rejects(publish(), {code:'55000'});
    await verifyAndRecord(edge);
    await publish();
    await db.exec("update storage.objects set version='fixture-v2'");
    await assert.rejects(publish(), {code:'55000'});
    console.log('No proof after failed verification; valid proof publishes; changed object fails');
  } finally {
    await db.close();
    rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
