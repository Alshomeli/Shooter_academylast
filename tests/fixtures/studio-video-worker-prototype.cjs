// Local integration proof only. Keep media probing in an isolated, network-disabled
// worker before exposing a production entry point. Accept bytes, never a URL.
const { execFile } = require('node:child_process');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const LIMIT_BYTES = 20 * 1024 * 1024;
const LIMIT_US = 45_000_000n;

function micros(value) {
  if (typeof value !== 'string' || !/^-?\d{1,8}(?:\.\d{1,6})?$/.test(value)) {
    throw new Error('Unverifiable media timing');
  }
  const neg = value[0] === '-';
  const [whole, fraction = ''] = (neg ? value.slice(1) : value).split('.');
  const us = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  return neg ? -us : us;
}

async function verifyStudioVideo(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > LIMIT_BYTES
      || bytes.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Invalid MP4 size or format');
  const dir = await mkdtemp(join(tmpdir(), 'shooter-studio-probe-'));
  try {
    const file = join(dir, 'input.mp4');
    await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    const { stdout } = await exec('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-show_format', '-show_streams', '-show_packets',
      '-show_entries', 'format=duration:format_tags=major_brand:stream=index,codec_type:stream_disposition=attached_pic:packet=stream_index,pts_time,duration_time',
      '-of', 'json', file,
    ], { timeout: 7000, maxBuffer: 4 * 1024 * 1024 });
    const { format, streams = [], packets = [] } = JSON.parse(stdout);
    if (!/^(?:isom|iso[2-9]|mp4[12]|avc1|dash|MSNV)$/.test(format.tags?.major_brand ?? '')) {
      throw new Error('Unsupported MP4 brand');
    }
    const active = streams.filter(s => ['video', 'audio'].includes(s.codec_type) && !s.disposition?.attached_pic);
    const activeIds = new Set(active.map(s => s.index));
    const videoIds = new Set(active.filter(s => s.codec_type === 'video').map(s => s.index));
    let videoPackets = 0;
    let max = micros(format.duration);
    if (max <= 0n) throw new Error('Unverifiable media duration');
    for (const packet of packets) {
      if (!activeIds.has(packet.stream_index)) continue;
      if (videoIds.has(packet.stream_index)) videoPackets++;
      const length = micros(packet.duration_time);
      if (length <= 0n) throw new Error('Unverifiable packet duration');
      const end = micros(packet.pts_time) + length;
      if (end > max) max = end;
    }
    if (!videoPackets || max > LIMIT_US) throw new Error('Video missing or exceeds 45 seconds');
    return Number((max + 999n) / 1000n);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
module.exports = { verifyStudioVideo };
