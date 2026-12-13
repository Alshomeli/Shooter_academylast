import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';

const source = await readFile(new URL('../supabase/functions/telegram-reply/index.ts', import.meta.url), 'utf8');
const config = await readFile(new URL('../supabase/config.toml', import.meta.url), 'utf8');

test('Telegram webhook requires the provider secret and is configured without platform JWT verification', () => {
  assert.match(source, /optionalServerEnv\("TELEGRAM", "WEBHOOK", "SECRET"\)/);
  assert.match(source, /X-Telegram-Bot-Api-Secret-Token/);
  assert.match(source, /status:\s*401/);
  assert.match(config, /\[functions\.telegram-reply\][\s\S]*verify_jwt\s*=\s*false/);
});

test('Telegram manager is limited to direct chats and an explicit chat allowlist', () => {
  assert.match(source, /chatType !== "private"/);
  assert.match(source, /optionalServerEnv\("TELEGRAM", "MANAGER", "CHAT", "IDS"\)/);
  assert.match(source, /isAuthorizedManagerChat/);
  assert.match(source, /BOOTSTRAP_MANAGER_CHAT_HASHES/);
  assert.match(source, /crypto\.subtle\.digest\("SHA-256"/);
  assert.doesNotMatch(source, /(?:chat_?id\s*[:=]+\s*["']?-?\d{6,14}\b|["']-?\d{8,14}["'])/i);
  assert.match(source, /\/whoami/);
});

test('Telegram manager mutations are limited to explicit approval RPCs', () => {
  assert.match(source, /ملخص اليوم/);
  assert.match(source, /transactions/);
  assert.match(source, /subscriptions/);
  assert.match(source, /telegram_approve_registration_application/);
  assert.match(source, /telegram_approve_staff_application/);
  assert.match(source, /reg:approve:/);
  assert.match(source, /staff:approve:/);
  assert.doesNotMatch(source, /\.insert\(/);
  assert.doesNotMatch(source, /\.update\(/);
  assert.doesNotMatch(source, /\.delete\(/);
});

test('Telegram bot credentials stay in server environment', () => {
  assert.match(source, /Deno\.env\.get\("TELEGRAM_BOT_TOKEN"\)/);
  assert.match(source, /Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/);
  assert.doesNotMatch(source, /\b\d{8,12}:[A-Za-z0-9_-]{20,}\b/);
});


test('Telegram webhook bootstrap secret is stored only as a digest', () => {
  assert.match(source, /BOOTSTRAP_WEBHOOK_SECRET_HASHES/);
  assert.match(source, /isAuthorizedWebhookSecret/);
  assert.match(source, /crypto\.subtle\.digest\("SHA-256"/);
  assert.doesNotMatch(source, /hash === "[a-f0-9]{64}"/);
  assert.match(source, /shooter_check_telegram_v1/);
});


test('Telegram server-side PostgREST calls authenticate with service role as apikey and bearer', () => {
  assert.match(source, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(source, /SUPABASE_SECRET_KEYS/);
  assert.match(source, /serverApiKey/);
  assert.match(source, /if \(SUPABASE_SERVICE_ROLE_KEY\) return SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(source, /apikey:\s*serverApiKey\(\)/);
  assert.match(source, /Authorization:\s*[\`'\"]Bearer\s*\$\{serverApiKey\(\)\}/);
  assert.doesNotMatch(source, /createClient\(/);
});

test('Telegram understands common Arabic phrasing beyond exact slash commands', () => {
  assert.match(source, /value\.includes\("ملخص"\)/);
  assert.match(source, /value\.includes\("دفع"\)/);
  assert.match(source, /value\.includes\("اشتراك"\)/);
});


test('Telegram manager accepts private voice notes and transcribes them server-side', () => {
  assert.match(source, /original\s*=\s*retry\s*\?\s*message\.reply_to_message\s*:\s*message/);
  assert.match(source, /original\?\.voice\s*\?\?\s*original\?\.audio/);
  assert.match(source, /getFile\?file_id=/);
  assert.match(source, /api\.telegram\.org\/file\/bot/);
  assert.doesNotMatch(source, /openai|whisper|gpt-/i);
  assert.match(source, /geminiKey/);
  assert.match(source, /generativelanguage\.googleapis\.com/);
  assert.match(source, /inline_data/);
  assert.match(source, /MAX_VOICE_BYTES/);
});

test('Voice transcription happens only after manager authorization', async () => {
  const reports = await readFile(new URL('../supabase/functions/telegram-reply/reports.ts', import.meta.url), 'utf8');
  const bundle = 'const {clean,shift,reportRequest,detailedReport,splitMessages}=(()=>{\n' +
    reports.replace(/^export /gm, '') + '\nreturn {clean,shift,reportRequest,detailedReport,splitMessages}})();\n' +
    source.replace(/^import .*;\n/gm, '');
  let handler;
  let role = 'coach';
  const calls = [];
  const deno = { env: { get: () => 'fixture' }, serve: fn => { handler = fn; } };
  async function mock(url) {
    if (url.endsWith('/telegram_identity')) {
      calls.push('identity');
      return Response.json([{ role, user_id: 'fixture' }]);
    }
    if (url.includes('/getFile?')) {
      calls.push('getFile');
      return Response.json({ ok: true, result: { file_path: 'voice/test.oga' } });
    }
    if (url.includes('/file/bot')) {
      calls.push('download');
      return new Response('OggSfixture');
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      calls.push('transcribe');
      return new Response('', { status: 429 });
    }
    if (url.endsWith('/sendMessage')) return Response.json({ ok: true });
    throw Error('Unexpected request');
  }
  Function('Deno', 'fetch', stripTypeScriptTypes(bundle))(deno, mock);
  const base = { chat: { type: 'private', id: 22 }, from: { id: 22 }, message_id: 2 };
  const original = { ...base, message_id: 1, voice: { file_id: 'fixture' } };
  async function send(message) {
    calls.length = 0;
    const result = await handler(new Request('https://test', {
      method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'fixture' },
      body: JSON.stringify({ message }),
    }));
    assert.equal(result.status, 200);
    return calls.slice();
  }
  for (const message of [original, ...['/retryvoice', '/listen'].map(text =>
    ({ ...base, text, reply_to_message: original }))]) {
    for (role of ['coach', 'parent', 'receptionist', 'accountant']) {
      assert.deepEqual(await send(message), ['identity']);
    }
    role = 'manager';
    assert.deepEqual(await send(message), ['identity', 'getFile', 'download', 'transcribe']);
    assert.deepEqual(await send({ ...message, chat: { type: 'group', id: 22 } }), []);
  }
});

test('Telegram Smart Admin v2 supports safe natural-language read queries', () => {
  assert.match(source, /classifyAdminQuestion/);
  assert.match(source, /deterministicAdminIntent/);
  assert.match(source, /geminiText/);
  assert.match(source, /generateContent/);
  assert.match(source, /"coaches"/);
  assert.match(source, /"attendance"/);
  assert.match(source, /"registrations"/);
  assert.match(source, /"revenue"/);
  assert.match(source, /role:\s*"eq\.coach"/);
});

test('Smart Admin v2 keeps model output away from SQL and database identifiers', () => {
  assert.match(source, /لا تنشئ SQL/);
  assert.match(source, /ADMIN_INTENTS/);
  assert.match(source, /ADMIN_PERIODS/);
  assert.doesNotMatch(source, /execute_sql/i);
  assert.doesNotMatch(source, /\.insert\(/);
  assert.doesNotMatch(source, /\.update\(/);
  assert.doesNotMatch(source, /\.delete\(/);
  assert.doesNotMatch(source, /execute_sql/i);
});

test('Smart Admin v2 supports bounded Bahrain date ranges', () => {
  assert.match(source, /adminDateRange/);
  assert.match(source, /this_month/);
  assert.match(source, /last_month/);
  assert.match(source, /next_7_days/);
  assert.match(source, /transaction_date\.gte/);
  assert.match(source, /session_date\.gte/);
  assert.match(source, /submitted_at\.gte/);
});


test('Telegram financial summaries use the canonical revenue transaction type', () => {
  assert.match(source, /String\(row\.type\)\.toLowerCase\(\) === "revenue"/);
  assert.doesNotMatch(source, /String\(row\.type\)\.toLowerCase\(\) === "income"/);
  assert.match(source, /const revenues = rows\.filter/);
});


test('optional Telegram overrides do not trigger Bolt secret requirements', () => {
  assert.doesNotMatch(source, /Deno\.env\.get\("TELEGRAM_WEBHOOK_SECRET"\)/);
  assert.doesNotMatch(source, /Deno\.env\.get\("TELEGRAM_MANAGER_CHAT_IDS"\)/);
  assert.match(source, /parts\.join\("_"\)/);
});


test('Telegram staff and manager application callbacks require private authorized manager chats', () => {
  assert.match(source, /staff:approve:/);
  assert.match(source, /staff:review:/);
  assert.match(source, /callbackChatType !== "private"/);
  assert.match(source, /isAuthorizedManagerChat\(callbackChatId\)/);
  assert.match(source, /sha256Hex\(String\(callbackChatId\)\)/);
  assert.match(source, /telegram_approve_staff_application/);
  assert.match(source, /answerCallbackQuery/);
});


test('telegram manager assistant keeps payment proof and staff document queries in daily operations', () => {
  assert.match(source, /"payment_proofs"/);
  assert.match(source, /"staff_documents"/);
  assert.match(source, /إثباتات الدفع بانتظار التحقق/);
  assert.match(source, /شهادات\/رخص الطاقم/);
  assert.match(source, /parsedQuestion\.intent === "payment_proofs"/);
  assert.match(source, /parsedQuestion\.intent === "staff_documents"/);
});


test('Parent Telegram identity is supported without administrative operations', () => {
  assert.match(source, /role\?: "manager" \| "coach"/);
  assert.match(source, /role\?: "manager" \| "coach" \| "parent"/);
  assert.match(source, /telegram_identity/);
  assert.match(source, /result\.role!==role/);
  assert.match(source, /allowed\(role,ref\)/);
  assert.match(source, /message\.from\?\.id!==chatId/);
});

test('Coach attendance and completion are scoped by the verified chat and reviewed session', () => {
  assert.match(source, /shooter_rollcall_v1',\{p_chat:chatId,p_op:op,p_ref:ref,p_index:i/);
  assert.match(source, /role!=='coach'\|\|!identity\.staff_id/);
  assert.match(source, /shooter_coach_close_v1',\{p_chat:chatId,p_ref:ref,p_confirm:op==='confirmclose'/);
  assert.doesNotMatch(source, /p_coach_id:|coach_id: coachId|p_date: today/);
  assert.doesNotMatch(source, /telegram_ensure_today_trainings/);
  assert.match(source, /تأكيد إنهاء الحصة/);
  assert.match(source, /الحضور الناقص/);
  assert.match(source, /training:complete:today/);
  assert.match(source, /تراجع عن تعديل اللاعب/);
  assert.match(source, /مراجعة قبل الحفظ/);
  assert.match(source, /تأكيد حفظ جميع التغييرات/);
});

test('Role menus restrict the six daily operations and recording separately', () => {
  for (const label of ['ملخص اليوم','حضور اليوم','اشتراكات اليوم','المدفوعات اليوم','تدريبات اليوم','تقييمات اللاعبين','تسجيل الحضور']) assert.ok(source.includes(label));
  assert.match(source, /menuKeys\(role\)/);
  assert.match(source, /allowed\(r,k\)/);
  assert.match(source, /canRecord\(role\)/);
  assert.match(source, /shooter_digest_v1/);
  assert.doesNotMatch(source, /p_role:|p_staff_id:/);
});

test("Parent Telegram menu reads only children linked to the verified parent identity", () => {
  assert.match(source, /"parent" \| "accountant" \| "receptionist"; user_id\?: string; staff_id\?: string; parent_id\?: string/);
  const handler = source.match(/^async function handleParentCallback\([\s\S]*?^}/m)?.[0];
  assert.ok(handler);
  assert.match(handler, /fetchTelegramIdentity\(chatId\)/);
  assert.match(handler, /identity\?\.role !== "parent" \|\| !identity\.parent_id/);
  assert.deepEqual([...handler.matchAll(/await read\("([^"]+)", \{([^}]+)\}/g)].map(([, table, params]) => [table, params.trim()]), [
    ['players', 'parent_id: "eq." + identity.parent_id, archived_at: "is.null", select: "id,name,status", order: "name.asc"'],
  ]);
  assert.match(source, /callback_data: "parent:children"/);
});

test("Parent callbacks are handled before manager-only callbacks", () => {
  assert.match(source, /handleParentCallback\(callbackQuery\)/);
  assert.ok(source.indexOf("handleParentCallback(callbackQuery)") < source.indexOf("handleManagerCallback(callbackQuery)"));
});
