import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const parent = '11111111-1111-4111-8111-111111111111';
const receipt = '22222222-2222-4222-8222-222222222222';
const file = { name: 'receipt.pdf', type: 'application/pdf', size: 2500 };

async function loadClient(enabled, service) {
  const context = await build({
    entryPoints: ['src/lib/family-receipt-upload.ts'],
    bundle: true, write: false, platform: 'node', format: 'esm',
    define: { 'import.meta.env.VITE_ENABLE_FAMILY_RECEIPTS': JSON.stringify(String(enabled)) },
    plugins: [{ name: 'isolated-receipt', setup(build) {
      build.onResolve({ filter: /^\.\/supabase\.ts$/ }, () => ({ path: 'supabase', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: 'export const supabase = globalThis[Symbol.for("isolated-receipt-supabase")];',
      }));
    } }],
  });
  globalThis[Symbol.for('isolated-receipt-supabase')] = service;
  try {
    const uniqueSource = context.outputFiles[0].text + '\n// ' + crypto.randomUUID();
    return await import('data:text/javascript;base64,' + Buffer.from(uniqueSource).toString('base64'));
  } finally {
    delete globalThis[Symbol.for('isolated-receipt-supabase')];
  }
}

function fixture({ authError, uploadError, rpcError, returnedId = receipt } = {}) {
  const calls = [];
  const service = {
    auth: { getUser: async () => {
      calls.push(['auth']);
      return { data: { user: authError ? null : { id: parent } }, error: authError };
    }},
    storage: { from: bucket => ({
      upload: async (path, blob, options) => {
        calls.push(['upload', bucket, path, blob, options]);
        return { error: uploadError };
      },
    }) },
    rpc: async (name, payload) => {
      calls.push(['rpc', name, payload]);
      return { data: returnedId, error: rpcError };
    },
  };
  return { calls, service };
}

test('a corrected receipt with valid leap-day date uploads in private storage and goes to review', async () => {
  const { calls, service } = fixture();
  const { resubmitFamilyReceiptForReview } = await loadClient(true, service);
  await resubmitFamilyReceiptForReview(receipt, '2024-02-29', file);
  const [, upload, rpc] = calls;
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], ['auth']);
  assert.match(upload[2], new RegExp('^' + parent + '/family/[a-f0-9-]{36}\\.pdf$'));
  assert.deepEqual(upload, ['upload', 'payment-proofs', upload[2], file, { upsert: false, contentType: 'application/pdf' }]);
  assert.deepEqual(rpc, ['rpc', 'resubmit_family_payment_receipt', { p_receipt_id: receipt, p_proof_path: upload[2], p_transfer_date: '2024-02-29' }]);
});

test('disabled, invalid dates, unsupported files, and invalid IDs cannot upload or submit', async () => {
  const { calls, service } = fixture();
  const off = await loadClient(false, service);
  await assert.rejects(off.resubmitFamilyReceiptForReview(receipt, '2024-02-29', file), /disabled/);
  const { resubmitFamilyReceiptForReview } = await loadClient(true, service);
  for (const date of ['2026-02-30', '2026-02-29', '16/12/2026']) {
    await assert.rejects(resubmitFamilyReceiptForReview(receipt, date, file), /Invalid transfer date/);
  }
  await assert.rejects(resubmitFamilyReceiptForReview('-'.repeat(36), '2024-02-29', file), /Invalid receipt/);
  await assert.rejects(resubmitFamilyReceiptForReview(receipt, '2024-02-29', { ...file, type: 'text/html' }), /Unsupported receipt/);
  await assert.rejects(resubmitFamilyReceiptForReview(receipt, '2024-02-29', { ...file, size: 0 }), /5 MB/);
  assert.deepEqual(calls, []);
});

test('upload failure stops before review and an unconfirmed response is not treated as success', async () => {
  for (const options of [{ authError: new Error('session expired') }, { uploadError: new Error('upload failed') }, { returnedId: null }, { rpcError: new Error('request interrupted') }]) {
    const { calls, service } = fixture(options);
    const { resubmitFamilyReceiptForReview } = await loadClient(true, service);
    await assert.rejects(resubmitFamilyReceiptForReview(receipt, '2024-02-29', file));
    assert.deepEqual(calls.map(call => call[0]), options.authError ? ['auth'] : options.uploadError ? ['auth', 'upload'] : ['auth', 'upload', 'rpc']);
  }
});
