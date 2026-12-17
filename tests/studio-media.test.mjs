import assert from 'node:assert/strict';
import test from 'node:test';
import { readStudioVideoDuration, validateContentFile } from '../src/lib/studio-media.ts';

const mp4 = () => new File([new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112])], 'clip.mp4', { type: 'video/mp4' });
test('Studio videos accept 45 seconds at most and reject absent duration', async () => {
  await validateContentFile(mp4(), true, async () => 45);
  for (const seconds of [Infinity, NaN, 0, -1, 45.1]) {
    await assert.rejects(validateContentFile(mp4(), true, async () => seconds), /مدة الفيديو/);
  }
});

test('invalid format and oversized videos are rejected before loading metadata', async () => {
  const neverRead = async () => assert.fail('Metadata should not be loaded');
  const invalid = new File(['not a video'], 'invalid.mp4', { type: 'video/mp4' });
  const oversized = new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'oversized.mp4', { type: 'video/mp4' });
  await assert.rejects(validateContentFile(invalid, true, neverRead), /محتوى الملف/);
  await assert.rejects(validateContentFile(oversized, true, neverRead), /20/);
});

test('video metadata reader always revokes its URL after metadata or decode error', async t => {
  for (const success of [true, false]) {
    await t.test(String(success), async sub => {
      const savedDocument = globalThis.document;
      const video = {
        videoWidth: 320, videoHeight: 240, duration: 12,
        removeAttribute() {}, load() {},
        set src(value) {
          assert.equal(value, 'blob:studio-test');
          queueMicrotask(() => (success ? this.onloadedmetadata : this.onerror)());
        },
      };
      const revoke = sub.mock.method(URL, 'revokeObjectURL', () => {});
      sub.mock.method(URL, 'createObjectURL', () => 'blob:studio-test');
      globalThis.document = { createElement: () => video };
      try {
        if (success) assert.equal(await readStudioVideoDuration(mp4()), 12);
        else await assert.rejects(readStudioVideoDuration(mp4()), /قراءة مدة الفيديو/);
        assert.equal(revoke.mock.callCount(), 1);
        assert.equal(video.onloadedmetadata, null);
        assert.equal(video.onerror, null);
      } finally { globalThis.document = savedDocument; }
    });
  }
});
