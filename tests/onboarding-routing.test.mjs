import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundleStore = (simulateEnabled = false) => build({
  entryPoints: ['src/lib/store.ts'], bundle: true, write: false, tsconfig: 'tsconfig.app.json', platform: 'node', format: 'esm',
  plugins: [{ name: 'mock-auth', setup(b) {
    if (simulateEnabled) {
      b.onResolve({ filter: /^@\/lib\/manager-mfa-policy$/ }, () => ({ path: 'enabled', namespace: 'policy' }));
      b.onLoad({ filter: /.*/, namespace: 'policy' }, () => ({ contents: 'export const MANAGER_MFA_ENABLED = true;' }));
    }
    b.onResolve({ filter: /^@\/lib\/supabase$/ }, () => ({ path: 'mock', namespace: 'mock' }));
    b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const supabase = globalThis.__routingSupabase;', loader: 'js' }));
  } }],
});
let rows, metadata, updates, queries, factors, level, sessionId;
globalThis.window = { location: { search: '' } };
globalThis.__routingSupabase = {
  auth: {
    getUser: async () => ({ data: { user: { id: 'self', email: 'test@example.invalid', user_metadata: metadata, factors } } }),
    getSession: async () => ({data:{session:{user:{id:sessionId}}}}),
    mfa: {getAuthenticatorAssuranceLevel: async () => ({data:{currentLevel: level}})},
    updateUser: async ({data}) => { updates.push(data); Object.assign(metadata, data); return {}; },
  },
  from(table) {
    queries.push(table);
    const chain = { select() { return chain; }, eq() { return chain; }, order() { return chain; }, limit() { return chain; },
      async maybeSingle() { return { data: rows[table] ?? null, error: null }; } };
    return chain;
  },
};
const importStore = bundle => import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const { db } = await importStore(await bundleStore());
function reset(search = '') { rows = {}; metadata = {}; updates = []; queries = []; window.location.search = search; }
test('Google staff applicant retains intent with no staff permissions', async () => {
  reset('?view=staff-registration');
  const user = await db.getCurrentUser();
  assert.equal(user.registrationOnly, true); assert.equal(user.registrationMode, 'staff');
  assert.deepEqual(updates, [{onboarding_mode:'staff'}]);
  window.location.search = '';
  assert.equal((await db.getCurrentUser()).registrationMode, 'staff');
});
test('existing and disabled accounts override URL and metadata', async () => {
  for (const status of ['active', 'inactive']) {
    reset('?view=registration');
    rows.staff = { id: 's1', role: 'coach', status };
    const user = await db.getCurrentUser();
    assert.equal(user.role, 'coach'); assert.equal(Boolean(user.registrationOnly), false);
    assert.equal(Boolean(user.accountDisabled), status === 'inactive');
    assert.equal(updates.length, 0);
  }
});
test('existing applications take priority over entry links', async () => {
  reset('?view=registration');
  rows.staff_applications = { requested_role: 'coach', status: 'pending' };
  assert.equal((await db.getCurrentUser()).registrationMode, 'staff');
  reset('?view=staff-registration');
  rows.registration_applications = { id: 'parent-request' };
  assert.equal((await db.getCurrentUser()).registrationMode, 'parent');
  assert.equal(updates.length, 0);
});
test('unidentified user sees choice instead of parent portal', async () => {
  reset();
  const user = await db.getCurrentUser();
  assert.equal(user.registrationMode, 'choose'); assert.equal(user.registrationOnly, true);
  assert.equal(updates.length, 0);
});

test('paused manager verification skips assurance checks and leaves factors intact', async () => {
  reset();
  rows.staff = { id: 's1', role: 'manager', status: 'active' };
  factors = [{ id: 'active', status: 'verified', factor_type: 'totp' }];
  level = null;
  const manager = await db.getCurrentUser();
  assert.equal(manager.role, 'manager');
  assert.equal(manager.managerMfa, undefined);
  assert.deepEqual(factors, [{ id: 'active', status: 'verified', factor_type: 'totp' }]);
  assert.deepEqual(updates, []);
});

test('when enabled, manager gate tracks verified factors, assurance and the authenticated account', async () => {
  const { db } = await importStore(await bundleStore(true));
  reset();
  rows.staff = { id: 's1', role: 'manager', status: 'active' };
  sessionId = 'self';
  level = 'aal1';
  factors = [{ id: 'pending', status: 'unverified', factor_type: 'totp' }];
  assert.equal((await db.getCurrentUser()).managerMfa, undefined);
  factors.push({ id: 'active', status: 'verified', factor_type: 'totp' });
  assert.deepEqual((await db.getCurrentUser()).managerMfa, { required: true, factorIds: ['active'] });
  level = 'aal2';
  assert.equal((await db.getCurrentUser()).managerMfa.required, false);
  sessionId = 'other';
  await assert.rejects(db.getCurrentUser(), /Session changed/);
  sessionId = 'self';
  level = null;
  await assert.rejects(db.getCurrentUser(), /confirm session/);
  rows.staff.role = 'coach';
  assert.equal((await db.getCurrentUser()).managerMfa, undefined);
});
