// Prototype container interface: raw bytes in, a sanitized result out.
const { verifyStudioVideo } = require('./verify.cjs');
const limit = 20 * 1024 * 1024;
async function main() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) throw new Error('Video too large');
    chunks.push(chunk);
  }
  const durationMs = await verifyStudioVideo(Buffer.concat(chunks, size));
  process.stdout.write(JSON.stringify({ ok: true, durationMs }) + '\n');
}
main().catch(() => {
  process.stdout.write(JSON.stringify({ ok: false, code: 'video_not_verified' }) + '\n');
  process.exitCode = 1;
});
