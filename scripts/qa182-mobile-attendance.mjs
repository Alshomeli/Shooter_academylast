import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium, devices } = createRequire(import.meta.url)(process.env.RUNNER_TEMP + '/qa182/node_modules/playwright');
const origin = 'http://127.0.0.1:4173';
const sb = 'https://isqsnmtfdsmokbzvktkc.supabase.co';
const key = process.env.VITE_SUPABASE_ANON_KEY;
const team = { id: 'qa182-e2e-1712-7f21-team', category: 'qa139-t1' };
const gk = { id: 'qa182-e2e-1712-7f21-goalkeeper', category: 'qa-gk-category-20261217' };
const people = {
  manager: ['qa139-manager@example.invalid', 'QA_MANAGER'],
  coach: ['qa139-coach-a@example.invalid', 'QA_COACH'],
  goalkeeper: ['qa139-goalkeeper@example.inval', 'QA_GOALKEEPER'],
};
assert(key?.startsWith('sb_publishable_') && process.env.VITE_SUPABASE_URL === sb);
for (const [, env] of Object.values(people)) assert(process.env[env], 'Shooter test account unavailable');
let stage = 'start browser';
const browser = await chromium.launch();
const contexts = [];
const selectedPlayers = new Map();
async function login(role) {
  stage = 'browser login: ' + role;
  const [email, env] = people[role];
  const ctx = await browser.newContext({ ...devices['Galaxy S9+'], serviceWorkers: 'block', locale: 'ar-BH' });
  contexts.push(ctx);
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || (url.origin === sb && !url.pathname.startsWith('/functions/'))) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(13000);
  await page.goto(origin + '/?view=login');
  const password = page.locator('input[type=password]:visible');
  await page.locator('input[type=email]:visible').fill(email);
  await password.fill(process.env[env]);
  const [res] = await Promise.all([page.waitForResponse(r => r.url().startsWith(sb + '/auth/v1/token?') && r.request().method() === 'POST'), password.press('Enter')]);
  assert(res.ok());
  const auth = await res.json();
  assert.equal(auth.user?.email, email);
  await password.waitFor({ state: 'hidden' });
  ctx.qaAccessToken = auth.access_token;
  return { page, token: auth.access_token };
}
async function read(token, table, params) {
  const r = await fetch(sb + '/rest/v1/' + table + '?' + new URLSearchParams(params), { headers: { apikey: key, Authorization: 'Bearer ' + token } });
  assert(r.ok());
  return r.json();
}
const rows = (token, fixture) => read(token, 'attendance', { select: 'id,player_id,status', training_id: 'eq.' + fixture.id });
async function attendance(page) {
  const launch = page.getByRole('button', { name: /تسجيل حضور جديد|Record New Attendance/i });
  if (!await launch.isVisible()) {
    const label = /^(الحضور|الحضور والغياب|Attendance)$/i;
    const nav = page.getByRole('button', {name: label}).or(page.getByRole('link', {name: label})).filter({visible:true});
    if (!await nav.count()) {
      const menu = page.getByRole('button', {name:/فتح القائمة|القائمة|Open menu|Toggle sidebar|Menu/i}).filter({visible:true});
      if (await menu.count() === 1) await menu.click();
    }
    await nav.first().click();
  }
  await launch.waitFor();
  return launch;
}
async function trySave(actor, manager, fixture, other) {
  let savedIds;
  const launch = await attendance(actor.page);
  for (let pass = 0; pass < 2; pass++) {
    stage = 'choose attendance session: ' + fixture.id + ', pass ' + (pass + 1);
    await launch.click();
    const session = actor.page.locator('select').filter({has:actor.page.locator('option', {hasText:/اختر التدريب أو المباراة|Select training or match/})});
    const category = actor.page.locator('select').filter({has:actor.page.locator('option', {hasText:/اختر الفريق|Select team/})});
    await category.selectOption(fixture.category);
    await session.selectOption(fixture.id);
    assert.equal(await session.locator('option[value="' + other.id + '"]').count(), 0);
    const visibleCategories = await category.locator('option').evaluateAll(os => os.map(o => o.value));
    if (fixture === team) assert(!visibleCategories.includes(other.category), 'Team coach must not see the goalkeeper category');
    const buttons = actor.page.getByRole('button', {name:/^(حاضر|Present)$/i}).filter({visible:true});
    await buttons.nth(2).waitFor();
    if (fixture === gk) assert.equal(await buttons.count(), 6, 'Five goalkeeper rows plus the mark-all button');
    const row = buttons.nth(2).locator('..');
    const absent = row.getByRole('button', {name:/^(غائب|Absent)$/i});
    assert.equal(await absent.count(), 1);
    await buttons.nth(1).click();
    await absent.click();
    stage = 'save from mobile attendance: ' + fixture.id + ', pass ' + (pass + 1);
    const save = actor.page.getByRole('button', {name:/حفظ الكل|Save all/i});
    await save.click();
    await save.waitFor({state:'hidden'});
    stage = 'verify persisted rows as manager: ' + fixture.id + ', pass ' + (pass + 1);
    const after = await rows(manager.token, fixture);
    assert.equal(after.length, 2);
    assert.equal(new Set(after.map(r => r.player_id)).size, 2);
    assert.deepEqual(after.map(r => r.status).sort(), ['absent','present']);
    const ids = after.map(r => r.id).sort();
    if (savedIds) assert.deepEqual(ids,savedIds);
    savedIds = ids;
  }
  selectedPlayers.set(fixture.id, 2);
  console.log('PASS: mobile attendance, repeat save, and manager read for ' + fixture.id);
}
try {
  const manager = await login('manager');
  stage = 'validate fixed QA fixtures and clean baseline';
  for (const fixture of [team,gk]) {
    const found = await read(manager.token,'trainings',{select:'id,title,team_id',id:'eq.'+fixture.id});
    assert.deepEqual(found,[{id:fixture.id,title:fixture.id,team_id:fixture.category}]);
    assert.equal((await rows(manager.token,fixture)).length,0);
  }
  const coach = await login('coach');
  const goalkeeper = await login('goalkeeper');
  stage = 'read permitted session list in each test role';
  const coachSessions = await read(coach.token,'trainings',{select:'id',id:'in.('+team.id+','+gk.id+')'});
  const keeperSessions = await read(goalkeeper.token,'trainings',{select:'id',id:'in.('+team.id+','+gk.id+')'});
  assert(coachSessions.some(x=>x.id===team.id));
  assert(!coachSessions.some(x=>x.id===gk.id));
  assert(keeperSessions.some(x=>x.id===gk.id));
  await trySave(coach,manager,team,gk);
  await trySave(goalkeeper,manager,gk,team);
  assert.equal(selectedPlayers.size,2);
  console.log('PASS: both QA sessions saved one present and one absent, with no duplicates.');
} catch {
  console.error('QA did not complete at: ' + stage);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(contexts.map(async ctx => {
    if (ctx.qaAccessToken) await fetch(sb + '/auth/v1/logout?scope=local',{ method:'POST',headers:{apikey:key,Authorization:'Bearer '+ctx.qaAccessToken} });
    await ctx.close();
  }));
  await browser.close();
}
