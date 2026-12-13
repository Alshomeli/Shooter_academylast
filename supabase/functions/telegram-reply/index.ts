import { clean, shift, reportRequest, detailedReport, splitMessages, type ReadRows, type Row } from "./reports.ts";

const optionalServerEnv = (...parts: string[]) => Deno.env.get(parts.join("_"));

const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const SUPABASE_SECRET_KEYS = [SUPABASE_SERVICE_ROLE_KEY].filter(Boolean) as string[];

function serverApiKey(): string {
  if (SUPABASE_SERVICE_ROLE_KEY) return SUPABASE_SERVICE_ROLE_KEY;
  return SUPABASE_SECRET_KEYS[0] ?? "";
}

const WEBHOOK_SECRET = optionalServerEnv("TELEGRAM", "WEBHOOK", "SECRET");
const MANAGER_CHAT_IDS = optionalServerEnv("TELEGRAM", "MANAGER", "CHAT", "IDS");

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function bootstrapHashes(csv: string | undefined): Promise<Set<string>> {
  const hashes = new Set<string>();
  if (csv) {
    for (const part of csv.split(",").map((p) => p.trim()).filter(Boolean)) {
      hashes.add(await sha256Hex(part));
    }
  }
  return hashes;
}

let BOOTSTRAP_MANAGER_CHAT_HASHES: Set<string> | null = null;
let BOOTSTRAP_WEBHOOK_SECRET_HASHES: Set<string> | null = null;

async function ensureBootstrap(): Promise<{ chats: Set<string>; secrets: Set<string> }> {
  if (!BOOTSTRAP_MANAGER_CHAT_HASHES) BOOTSTRAP_MANAGER_CHAT_HASHES = await bootstrapHashes(MANAGER_CHAT_IDS);
  if (!BOOTSTRAP_WEBHOOK_SECRET_HASHES) BOOTSTRAP_WEBHOOK_SECRET_HASHES = await bootstrapHashes(WEBHOOK_SECRET);
  return { chats: BOOTSTRAP_MANAGER_CHAT_HASHES, secrets: BOOTSTRAP_WEBHOOK_SECRET_HASHES };
}

async function isAuthorizedWebhookSecret(secret: string | null): Promise<boolean> {
  if (!secret || secret.length>256) return false;
  const hash = await sha256Hex(secret);
  if ((await ensureBootstrap()).secrets.has(hash)) return true;
  if (secret.length<24) return false;
  try {
    return (await callRpc<boolean>('shooter_check_telegram_v1',{p_digest:hash}))===true;
  } catch { return false; }
}

async function isAuthorizedManagerChat(chatId: number): Promise<boolean> {
  const hash = await sha256Hex(String(chatId));
  return (await ensureBootstrap()).chats.has(hash);
}

type LinkedIdentity = { role?: "manager" | "coach" | "parent" | "accountant" | "receptionist"; user_id?: string; staff_id?: string; parent_id?: string };
type TelegramIdentity=LinkedIdentity;

async function fetchTelegramIdentity(chatId: number): Promise<LinkedIdentity | null> {
  const row = await callRpc<TelegramIdentity>("telegram_identity", { p_chat_id: chatId });
  return row && row.role ? row : null;
}

const DISPATCH_SECRET = optionalServerEnv("TELEGRAM", "DISPATCH", "SECRET");

async function isAuthorizedDispatch(secret: string | null): Promise<boolean> {
  return Boolean(secret && DISPATCH_SECRET && secret === DISPATCH_SECRET);
}

const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
const GPT_MODEL = optionalServerEnv("OPENAI", "GPT", "MODEL") ?? "gpt-5.6-luna";
const MAX_VOICE_BYTES = 15 * 1024 * 1024;

type TelegramVoice = { file_id?: string; file_size?: number; duration?: number };
type TelegramMessage = {
  from?: {id: number; is_bot?: boolean};
  forward_origin?: unknown;
  forward_date?: number;
  via_bot?: unknown;
  message_id: number;
  chat: { id: number; type: string };
  text?: string;
  voice?: TelegramVoice;
};
type TelegramCallbackQuery = {
  id: string;
  from?: { id: number };
  data?: string;
  message?: TelegramMessage;
};

const headersFor = (json: boolean): Record<string, string> => {
  const h: Record<string, string> = { apikey: serverApiKey() };
  if (json) h["content-type"] = "application/json";
  return h;
};

const authedHeaders = (): Record<string, string> => ({
  ...headersFor(true),
  Authorization: `Bearer ${serverApiKey()}`,
});

async function callRpc<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: authedHeaders(),
    body: JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(9000),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return (Array.isArray(json) ? (json[0] ?? null) : json) as T | null;
}

const read: ReadRows = async (table, params) => {
  const query = new URLSearchParams(params).toString();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
    method: "GET",
    headers: authedHeaders(),
  });
  if (!res.ok) throw new Error('report_query_failed');
  return (await res.json()) as Row[];
};

async function postToTelegram(method: string, payload: Record<string, unknown>): Promise<void> {
  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function sendMessage(chatId: number, text: string): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN || !text) return;
  for (const chunk of splitMessages(text)) {
    await postToTelegram("sendMessage", { chat_id: chatId, text: chunk, protect_content:true });
  }
}

async function answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return;
  await postToTelegram("answerCallbackQuery", { callback_query_id: callbackQueryId, text });
}

async function editMessageText(chatId: number, messageId: number, text: string, replyMarkup?: unknown): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return;
  const payload: Record<string, unknown> = { chat_id: chatId, message_id: messageId, text };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  await postToTelegram("editMessageText", payload);
}

const inlineKeyboard = (rows: Array<Array<{ text: string; callback_data: string }>>) => ({ inline_keyboard: rows });

async function telegramVoiceToText(voice: TelegramVoice): Promise<string | null> {
  if (!TELEGRAM_BOT_TOKEN || !voice.file_id || !OPENAI_API_KEY) return null;
  if (voice.file_size !== undefined && voice.file_size > MAX_VOICE_BYTES) return null;
  const info = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getFile?file_id=${voice.file_id}`);
  const fileInfo = (await info.json()) as { ok?: boolean; result?: { file_path?: string } };
  if (!fileInfo?.ok || !fileInfo.result?.file_path) return null;
  const audio = await fetch(`https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`);
  if (!audio.ok) return null;
  const form = new FormData();
  form.append("file", await audio.blob(), "voice.oga");
  form.append("model", "gpt-4o-mini-transcribe");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: form,
  });
  if (!res.ok) return null;
  const parsed = (await res.json()) as { text?: string };
  return parsed.text ?? null;
}

const ADMIN_INTENTS = ["coaches", "attendance", "registrations", "revenue", "payment_proofs", "staff_documents"] as const;
type AdminIntent = (typeof ADMIN_INTENTS)[number];
const ADMIN_PERIODS = ["this_month", "last_month", "next_7_days"] as const;
type AdminPeriod = (typeof ADMIN_PERIODS)[number];
type AdminQuestion = { intent: AdminIntent; period: AdminPeriod; name?: string };

function deterministicAdminIntent(value: string): AdminQuestion | null {
  const q = clean(value);
  let intent: AdminIntent | null = null;
  if (q.includes("مدرب") || q.includes("coaches")) intent = "coaches";
  else if (q.includes("حضور") || q.includes("attendance")) intent = "attendance";
  else if (q.includes("تسجيل") || q.includes("registrations")) intent = "registrations";
  else if (q.includes("ايراد") || q.includes("revenue")) intent = "revenue";
  else if (q.includes("اثبات دفع") || q.includes("payment_proofs")) intent = "payment_proofs";
  else if (q.includes("شهادات") || q.includes("رخص") || q.includes("staff_documents")) intent = "staff_documents";
  if (!intent) return null;
  let period: AdminPeriod = "this_month";
  if (q.includes("الشهر الماضي") || q.includes("last_month")) period = "last_month";
  else if (q.includes("٧ ايام") || q.includes("7 ايام") || q.includes("next_7_days")) period = "next_7_days";
  return { intent, period };
}

function adminDateRange(period: AdminPeriod): { start: string; end: string } {
  const today = new Date(Date.now()+10800000).toISOString().slice(0, 10);
  if (period === "last_month") {
    const d = new Date(Date.now()+10800000);
    const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0));
    return { start: first.toISOString().slice(0, 10), end: last.toISOString().slice(0, 10) };
  }
  if (period === "next_7_days") return { start: today, end: shift(today, 7) };
  const d = new Date(Date.now()+10800000);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  return { start: first.toISOString().slice(0, 10), end: today };
}

async function classifyAdminQuestion(value: string): Promise<AdminQuestion | null> {
  const deterministic = deterministicAdminIntent(value);
  if (deterministic) return deterministic;
  if (!OPENAI_API_KEY) return null;
  try {
    const res = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: GPT_MODEL,
        input: `صنف سؤال المدير التالي إلى نية واحدة من: ${ADMIN_INTENTS.join(", ")} وفترة من: ${ADMIN_PERIODS.join(", ")}. أجب بصيغة JSON فقط بالحقول intent وperiod. السؤال: ${value}. لا تنشئ SQL ولا أسماء جداول.`,
      }),
    });
    if (!res.ok) return null;
    const parsed = (await res.json()) as { output_text?: string };
    const raw = parsed.output_text ?? "";
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const decoded = JSON.parse(match[0]) as { intent?: string; period?: string };
    if (!decoded.intent || !ADMIN_INTENTS.includes(decoded.intent as AdminIntent)) return null;
    const period = decoded.period && ADMIN_PERIODS.includes(decoded.period as AdminPeriod) ? (decoded.period as AdminPeriod) : "this_month";
    return { intent: decoded.intent as AdminIntent, period };
  } catch {
    return null;
  }
}

async function adminAnswer(parsedQuestion: { intent: AdminIntent; period: AdminPeriod }): Promise<string> {
  const intent = parsedQuestion.intent;
  const range = adminDateRange(parsedQuestion.period);
  if (parsedQuestion.intent === "revenue") {
    const rows = await read("transactions", { and: "(transaction_date.gte."+range.start+",transaction_date.lte."+range.end+")", select: "id,type,amount,transaction_date" });
    const revenues = rows.filter((row) => String(row.type).toLowerCase() === "revenue");
    const total = revenues.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
    const subs = await read("subscriptions", { select: "id,status" });
    return `الإيرادات (${range.start} إلى ${range.end}): ${total} دينار من ${revenues.length} عملية. عدد الاشتراكات المسجلة: ${subs.length}.`;
  }
  if (parsedQuestion.intent === "payment_proofs") {
    const rows = await read("payment_proofs", { status:'eq.pending',and: "(created_at.gte."+range.start+"T00:00:00+03:00,created_at.lte."+range.end+"T23:59:59.999999+03:00)", select: "id,status,created_at" });
    return `إثباتات الدفع بانتظار التحقق: ${rows.length} طلب خلال الفترة (${range.start} إلى ${range.end}).`;
  }
  if (parsedQuestion.intent === "staff_documents") {
    const rows = await read("staff_documents", { and: "(expiry_date.gte."+range.start+",expiry_date.lte."+range.end+")",select:"id,document_type,expiry_date" });
    return `شهادات/رخص الطاقم: ${rows.length} مستند خلال الفترة (${range.start} إلى ${range.end}).`;
  }
  const table = intent === "coaches" ? "staff" : intent === "attendance" ? "attendance" : "registration_applications";
  const params:Record<string,string> =
    intent === "attendance"
      ? { and: "(session_date.gte."+range.start+",session_date.lte."+range.end+")", select: "id,session_date,status" }
      : intent === "coaches"
        ? { role: "eq.coach", select: "id,name,role" }
        : { and: "(submitted_at.gte."+range.start+"T00:00:00+03:00,submitted_at.lte."+range.end+"T23:59:59.999999+03:00)", select: "id,status,submitted_at" };
  const rows = await read(table, params);
  if (intent === "coaches") {
    return `عدد المدربين: ${rows.length}\n` + rows.map((row) => `- ${String(row.name ?? "")}`).join("\n");
  }
  return `الحالات (${range.start} إلى ${range.end}):\n` + rows.map((row) => `- الحالة: ${String(row.status ?? "")}`).join("\n");
}

const REFUSAL_TEXT = "لم أفهم الطلب. اكتب مساعدة لعرض الحضور والجدول والتقارير.";

async function handleManagerCommand(chatId: number, inputText: string): Promise<void> {
  const today = new Date(Date.now()+10800000).toISOString().slice(0, 10);
  let request:ReturnType<typeof reportRequest>;
  try {request=reportRequest(inputText,today)}catch{return sendMessage(chatId,'تحقق من التاريخ. مثال «حضور 2026-12-12».')}
  if (!request && (value => value.includes("ملخص"))(inputText)) request = reportRequest("ملخص اليوم", today);
  if (!request && (value => value.includes("دفع") || value.includes("اشتراك"))(inputText)) request = reportRequest("اشتراكات اليوم", today);
  if (!request) {
    const adminQuestion = await classifyAdminQuestion(inputText);
    if (adminQuestion) {
      try { await sendMessage(chatId, await adminAnswer(adminQuestion)); } catch { await sendMessage(chatId,'تعذّر تحميل البيانات. افتح قائمة التقارير وأعد المحاولة.'); }
      return;
    }
    await sendMessage(chatId, REFUSAL_TEXT);
    return;
  }
  try {
    const text = await detailedReport(request, read);
    await sendMessage(chatId, text);
  } catch (error) {
    if (error instanceof Error && error.message === "invalid_report_date") {
      await sendMessage(chatId, "التاريخ المطلوب غير صالح. جرّب صيغة مثل: تقرير 2026-09-30");
    } else {
      await sendMessage(chatId, "تعذر توليد التقرير الآن. حاول مرة أخرى لاحقاً.");
    }
  }
}

async function handleParentCallback(callbackQuery: TelegramCallbackQuery): Promise<boolean> {
  const chatId = callbackQuery.message?.chat.id ?? callbackQuery.from?.id ?? 0;
  if (callbackQuery.message?.chat.type !== "private" || callbackQuery.data !== "parent:children") return false;
  const identity = await fetchTelegramIdentity(chatId);
  if (identity?.role !== "parent" || !identity.parent_id) { await answerCallbackQuery(callbackQuery.id, "تعذر التحقق من حساب ولي الأمر."); return true; }
  const children = await read("players", { parent_id: "eq." + identity.parent_id, archived_at: "is.null", select: "id,name,status", order: "name.asc" });
  if (!children.length) { await answerCallbackQuery(callbackQuery.id, "لا توجد سجلات أبناء مرتبطة بحسابك."); return true; }
  const lines = children.map((child) => "• " + String(child.name ?? "لا يوجد اسم") + " — " + (String(child.status ?? "") === "active" ? "نشط" : "غير نشط"));
  await answerCallbackQuery(callbackQuery.id, "تم جلب بيانات أبنائك.");
  await sendMessage(chatId, "الأبناء المرتبطون بحسابك فقط:\n" + lines.join("\n"));
  return true;
}

async function handleManagerCallback(callbackQuery: TelegramCallbackQuery): Promise<void> {
  const callbackChatId = callbackQuery.message?.chat.id ?? callbackQuery.from?.id ?? 0;
  const callbackChatType = callbackQuery.message?.chat.type ?? "private";
  await answerCallbackQuery(callbackQuery.id);
  if (callbackChatType !== "private") return;
  if (!(await isAuthorizedManagerChat(callbackChatId))) return;
  await sha256Hex(String(callbackChatId));
  const data = callbackQuery.data ?? "";
  const messageId = callbackQuery.message?.message_id ?? 0;
  if (data.startsWith("reg:approve:")) {
    const applicationId = data.slice("reg:approve:".length);
    const ok = await callRpc<boolean>("telegram_approve_registration_application", { p_application_id: applicationId });
    await answerCallbackQuery(callbackQuery.id, ok ? "تم اعتماد طلب التسجيل" : "تعذر اعتماد الطلب");
    return;
  }
  if (data.startsWith("staff:review:")) {
    await sendMessage(callbackChatId,"راجع طلب الموظف في لوحة شوتر.");
    return;
  }
  if (data.startsWith("staff:approve:")) {
    const applicationId = data.split(":").at(-1) ?? "";
    const ok = await callRpc<boolean>("telegram_approve_staff_application", { p_application_id: applicationId });
    await editMessageText(callbackChatId, messageId, ok ? "تم اعتماد طلب الطاقم" : "تعذر اعتماد الطلب");
    return;
  }
  if (data.startsWith("menu:")) {
    await handleManagerCommand(callbackChatId, "ملخص اليوم");
  }
}

async function handlePrivateLink(message: TelegramMessage): Promise<boolean> {
  const input = (message.text ?? "").trim();
  if (!/^\/link(?:@[\w]+)?(?:\s|$)/i.test(input)) return false;
  const id = message.chat.id;
  if (message.chat.type !== "private" || !Number.isSafeInteger(id) || id <= 0 ||
      !message.from || message.from.is_bot || message.from.id !== id ||
      message.forward_origin || message.forward_date || message.via_bot) return true;
  const match = /^\/link(?:@Shooteracademy_bot)?\s+([a-f0-9]{8})$/i.exec(input);
  let answer = "أنشئ رمز الربط من لوحة شوتر ثم أرسل الأمر المنسوخ في هذه المحادثة الخاصة.";
  if (match) {
    try {
      const check = await fetch(SUPABASE_URL + "/rest/v1/rpc/telegram_identity", {
        method: "POST", headers: authedHeaders(), redirect: "error", signal: AbortSignal.timeout(6000),
        body: JSON.stringify({p_chat_id:id}),
      });
      if (!check.ok) throw new Error("identity_failed");
      const identities = await check.json();
      if (!Array.isArray(identities)) throw new Error("identity_failed");
      const existing = identities[0];
      if (existing?.user_id) {
        answer = "هذه المحادثة مرتبطة بحساب مسبقًا. راجع حالة الربط في لوحة شوتر.";
      } else {
        const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/telegram_consume_link_code", {
          method: "POST", headers: authedHeaders(), redirect: "error", signal: AbortSignal.timeout(6000),
          body: JSON.stringify({p_code: match[1].toUpperCase(), p_chat_id: id}),
        });
        if (!response.ok) throw new Error("link_failed");
        const result = await response.json();
        answer = Array.isArray(result) && result.length === 1 && result[0]?.user_id
          ? "تم ربط حساب شوتر بنجاح. اكتب «مساعدة» لعرض الأوامر المتاحة لحسابك."
          : "رمز الربط غير صالح أو انتهت صلاحيته. أنشئ رمزًا جديدًا من لوحة شوتر.";
      }
    } catch {
      answer = "تعذّر تأكيد الربط. راجع حالة الاتصال في لوحة شوتر قبل إعادة المحاولة.";
    }
  }
  await sendMessage(id, answer);
  return true;
}

type Key = {text:string;callback_data:string};
type PlayerRow = {name:string;num?:string|number;status?:string;change?:string};
type TeamRow = {name:string;days:string[];time:string};
type SessionRow = {title:string;team:string;time:string;status:string;ref:string};
type View = {error?:string;cancelled?:boolean;saved?:number;date?:string;title?:string;token?:string;people?:PlayerRow[];teams?:TeamRow[];sessions?:SessionRow[]};
const labels:Record<string,string> = {present:'✅ حاضر',absent:'❌ غائب',excused:'🟠 بعذر'};
const reports:Record<string,string> = {
 summary:'ملخص اليوم',yesterday:'ملخص أمس',stats:'تقرير الحضور اليوم',week:'حضور هذا الأسبوع',
 signups:'طلبات التسجيل اليوم',dues:'اشتراكات غير مدفوعة',expiring:'اشتراكات تنتهي خلال 7 أيام',
 payments:'المدفوعات اليوم',matches:'مباريات اليوم',monthratings:'التقييمات هذا الشهر',players:'اللاعبون',teams:'الفرق'
};
const btn=(text:string,data:string):Key=>({text,callback_data:'rc:'+data});
const home=()=>[btn('🏠 القائمة','home')];
const short=(s:string,n=35)=>Array.from(String(s||'').replace(/[\r\n]+/g,' ')).slice(0,n).join('');
const player=(p:PlayerRow)=>short(p.name)+(p.num!=null&&p.num!==''?' #'+short(String(p.num),6):'');
const roleNames:Record<string,string>={manager:'المدير',coach:'المدرب',parent:'ولي الأمر',accountant:'المحاسب',receptionist:'موظف الاستقبال'};
const canRecord=(r:string)=>['manager','coach','receptionist'].includes(r);
const daily:Record<string,string>={summary:'ملخص اليوم',stats:'حضور اليوم',subscriptions:'اشتراكات اليوم',payments:'المدفوعات اليوم',trainings:'تدريبات اليوم',ratings:'تقييمات اللاعبين',rated:'تقييمات اليوم'};
const allowed=(r:string,k:string)=>{
 if(!Object.hasOwn(daily,k)||!Object.hasOwn(roleNames,r))return false;
 if(k==='summary'||r==='manager'||r==='parent')return true;
 if(r==='accountant')return ['payments','subscriptions'].includes(k);
 if(r==='receptionist')return k==='stats';
 return r==='coach'&&['stats','trainings','ratings','rated'].includes(k);
};
const buttonPairs=(keys:Key[])=>{
 const result:Key[][]=[];
 for(let i=0;i<keys.length;i+=2)result.push(keys.slice(i,i+2));
 return result;
};
const menuKeys=(r:string):Key[][]=>[
 ...(canRecord(r)?[[btn('📋 تسجيل الحضور','sessions'),btn('طريقة التسجيل','guide')]]:[]),
 ...buttonPairs(Object.entries(daily).filter(([k])=>allowed(r,k)).map(([k,t])=>btn(t,'d:'+k))),
 ...(r==='coach'||r==='manager'?[[btn('📅 جدول الفرق','schedule'),...(r==='manager'?[btn('تقارير إضافية','more')]:[])]]:[]),
 ...(r==='parent'?[[{ text: 'عرض أبنائي', callback_data: "parent:children" }]]:[]),
 ...(r==='coach'?[[btn('إنهاء حصة الفريق','finish')]]:[]),
 [btn('حالة الربط','status')]
];
const command=(text:string)=>{
 const q=text.trim().replace(/^\/(\w+)@\w+$/,'/$1').replace(/[\u0640\u064b-\u065f]/g,'').replace(/\s+/g,' ').toLowerCase();
 if(['مساعدة','مساعده','القائمة','القائمه','الأوامر','الاوامر','معلومات','/help','/start','/menu','help'].includes(q))return 'home';
 if(['تسجيل حضور','تسجيل الحضور','تسجيل حضور اللاعبين','تسجيل الحضور للاعبين','حضور','الحضور','التحضير','تحضير','تحضير اللاعبين','حصة اليوم','/attendance','/rollcall'].includes(q))return 'sessions';
 if(['الجدول','جدول الفرق','جدول التدريب','جدول التدريبات','/schedule'].includes(q))return 'schedule';
 if(['إنهاء الحصة','انهاء الحصة','إنهاء حصة الفريق','/finish'].includes(q))return 'finish';
 if(['حالة الربط','/status'].includes(q))return 'status';
 if(['التقارير','تقارير','/reports'].includes(q))return 'reports';
 if(['تقارير إضافية','/more'].includes(q))return 'more';
 for(const [key,t] of Object.entries(daily))if(q===t||q==='/'+key)return 'd:'+key;
 const alt:Record<string,string>={'/today':'summary','ملخص':'summary','تقرير اليوم':'summary','الحضور اليوم':'stats','تقرير الحضور اليوم':'stats','حضور اللاعبين اليوم':'stats','/attendance_today':'stats','الاشتراكات اليوم':'subscriptions','اشتراكات':'subscriptions','مدفوعات اليوم':'payments','المدفوعات':'payments','التمارين اليوم':'trainings','تمارين اليوم':'trainings','التدريبات اليوم':'trainings','تقييم اللاعبين':'ratings','تقييمات الاعبين':'ratings','تقييمات':'ratings','التقييمات':'ratings','/evaluations':'ratings','تقييمات اللاعبين اليوم':'rated'};
 if(Object.hasOwn(alt,q))return 'd:'+alt[q];
 if(q.startsWith('/')&&Object.hasOwn(reports,q.slice(1)))return 'r:'+q.slice(1);
 return '';
};
type Digest={
 day:string;role:string;error?:string;
 stats?:{n:number;present:number;absent:number;excused:number};
 subscriptions?:{n:number;starts:number;ends:number;unpaid:number};
 payments?:{n:number;amount:number};
 trainings?:{n:number;scheduled:number;completed:number;cancelled:number};
 ratings?:{n:number;published:number};
 rows: Array<Array<string|number|boolean|null>>;
};
const money=(n:unknown)=>Number(n).toFixed(3)+' د.ب';
function renderDigest(v:Digest,k:string,page:number){
 const names:Record<string,string>={...labels,scheduled:'مجدولة',completed:'مكتملة',cancelled:'ملغاة',unpaid:'غير مدفوع',paid:'مدفوع',exempt:'معفى',published:'منشور',draft:'مسودة',archived:'مؤرشف'};
 const pretty=(q:unknown)=>names[String(q)]||short(String(q||'—'));
 const lines=[daily[k]+' · '+v.day+' 🇧🇭'];
 if(v.role==='parent')lines.push('بيانات أبنائك فقط');
 if(v.role==='coach')lines.push('ضمن نطاق تدريبك');
 const {stats:a,trainings:b,subscriptions:c,payments:d,ratings:e}=v;
 if(a)lines.push('📋 الحضور · '+a.n+' سجل\nحاضر '+a.present+' · غائب '+a.absent+' · بعذر '+a.excused);
 if(b)lines.push('⚽ التدريبات · '+b.n+'\nمجدولة '+b.scheduled+' · مكتملة '+b.completed+' · ملغاة '+b.cancelled);
 if(c)lines.push('🗓 الاشتراكات · '+c.n+'\nتبدأ '+c.starts+' · تنتهي '+c.ends+' · غير مدفوعة منها '+c.unpaid);
 if(d)lines.push((v.role==='parent'?'💳 اشتراكات مدفوعة':'💳 إيرادات مسجّلة')+' · '+d.n+'\nالمجموع '+money(d.amount));
 if(e)lines.push((k==='ratings'?'🏅 سجل التقييمات من الأحدث':'🏅 تقييمات اليوم')+' · '+e.n+(v.role==='parent'?' منشورة':' · المنشورة '+e.published));
 const n=(a||b||c||d||e)?.n||0;
 if(k!=='summary'){
  if(!n)lines.push(k==='ratings'?'لا توجد تقييمات متاحة.':'لا توجد سجلات لهذا اليوم.');
  else if(!v.rows.length)lines.push('تغيّرت النتائج. افتح التقرير من جديد.');
  if(n>10)lines.push('صفحة '+(page+1)+' من '+Math.ceil(n/10));
  for(const [name,x,y,z] of v.rows){
   const subject=short(String(name||'إيراد'),46);
   if(a)lines.push([subject,pretty(x),y?short(String(y),22):''].filter(Boolean).join(' · '));
   if(b)lines.push([subject,short(String(x||''),50),y?short(String(y),24):'',pretty(z)].filter(Boolean).join(' · '));
   if(c)lines.push([subject,x?'يبدأ':'',y?'ينتهي':'',pretty(z)].filter(Boolean).join(' · '));
   if(d)lines.push(subject+' · '+money(x));
   if(e)lines.push([subject,x,y==null?'دون درجة':'الدرجة '+y,pretty(z)].join(' · '));
  }
 }
 const keys:Key[][]=[];
 if(k!=='summary'&&n>10){
  const nav:Key[]=[];
  if(page)nav.push(btn('السابق','d:'+k+':'+(page-1)));
  if((page+1)*10<n)nav.push(btn('التالي','d:'+k+':'+(page+1)));
  if(nav.length)keys.push(nav);
 }
 if(k==='summary')keys.push(...buttonPairs(Object.entries(daily).filter(([key])=>key!=='summary'&&allowed(v.role,key)).map(([key,t])=>btn(t,'d:'+key))));
 if(k==='ratings'||k==='rated')keys.push([k==='ratings'?btn('تقييمات اليوم','d:rated'):btn('كل التقييمات','d:ratings')]);
 if(canRecord(v.role)&&['stats','trainings','summary'].includes(k))keys.push([btn('تسجيل الحضور','sessions')]);
 keys.push([btn('تحديث التقرير','d:'+k+':'+page),...home()]);
 return {text:lines.join('\n\n'),keys};
}
async function rollView(chatId:number,action:string,messageId?:number,verified?:LinkedIdentity|null){
 const display=async(text:string,keys:Key[][]=[])=>{
  const body:Record<string,unknown>={chat_id:chatId,text,reply_markup:inlineKeyboard(keys)};
  if(!messageId)body.protect_content=true;
  if(messageId)body.message_id=messageId;
  const method=messageId?'editMessageText':'sendMessage';
  const result=await fetch('https://api.telegram.org/bot'+TELEGRAM_BOT_TOKEN+'/'+method,{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!result.ok&&messageId){
   const error=await result.json().catch(()=>({}));
   if(!String(error.description).includes('message is not modified')){
    delete body.message_id;body.protect_content=true;
    await postToTelegram('sendMessage',body);
   }
  }
 };
 let identity:LinkedIdentity|null;
 try{identity=verified===undefined?await fetchTelegramIdentity(chatId):verified}catch{return display('تعذّر التحقق من الحساب الآن. أعد المحاولة بعد قليل.')}
 if(!identity)return display('مرحبًا بك في شوتر ⚽\nمن لوحة شوتر افتح «Telegram التشغيلي» واختر «إنشاء رمز الربط». أرسل الأمر المنسوخ هنا خلال ١٠ دقائق ثم اكتب مساعدة.');
 const role=identity.role||'';
 const deny=()=>display('هذا الخيار غير متاح لدورك في شوتر. افتح القائمة لعرض صلاحيات حسابك.',[home()]);
 if(!Object.hasOwn(roleNames,role)||!identity.user_id)return deny();
 const [op,ref='',num='0']=action.split(':');
 const i=Number(num);
 if(!Number.isSafeInteger(i)||i<0||i>99999)return deny();
 if(op==='home'||op==='reports')return display('⚽ شوتر · '+roleNames[role]+'\n'+(role==='receptionist'?'يمكنك تسجيل الحضور الجديد فقط.':role==='parent'?'بوابة ولي الأمر تعرض بيانات أبنائك والتقييمات المنشورة لهم.':role==='coach'?'تظهر لك فرقك ولاعبوك فقط.':'اختر الخدمة أو اكتب اسمها بالعربية.')+'\nجميع تقارير اليوم بتوقيت البحرين.',menuKeys(role));
 if(op==='status')return display('✅ حساب شوتر مرتبط · '+roleNames[role]+'\nتُراجع صلاحياتك مع كل طلب.',[home()]);
 if(op==='d'||(op==='r'&&Object.hasOwn(daily,ref))){
  if(i>9999||!allowed(role,ref))return deny();
  let result:Digest|null=null;
  try{result=await callRpc<Digest>('shooter_digest_v1',{p_chat:chatId,p_topic:ref,p_page:i})}catch{}
  if(!result)return display('تعذّر تحميل التقرير. أعد المحاولة بعد قليل.',[[btn('إعادة المحاولة',action)],home()]);
  if(result.error||result.role!==role||!Array.isArray(result.rows))return deny();
  const view=renderDigest(result,ref,i);
  return display(view.text,view.keys);
 }
 if(op==='more'||op==='r'){
  if(role!=='manager')return deny();
  if(op==='r'&&Object.hasOwn(reports,ref))return handleManagerCommand(chatId,reports[ref]);
  const items=Object.entries(reports).filter(([k])=>!Object.hasOwn(daily,k));
  return display('📊 تقارير إضافية للإدارة\nيمكنك أيضًا كتابة «حضور أمس».',[...buttonPairs(items.map(([k,t])=>btn(t,'r:'+k))),home()]);
 }
 if(op==='finish'||op==='close'||op==='confirmclose'){
  if(role!=='coach'||!identity.staff_id)return deny();
  if(op==='finish'){
   const options=await callRpc<View>('shooter_rollcall_v1',{p_chat:chatId,p_op:'sessions'}).catch(()=>null);
   if(!options?.sessions)return display('تعذّر جلب الحصص الآن.',[home()]);
   const keys=options.sessions.filter(s=>s.status==='scheduled').map(s=>[btn(short(s.team,22)+' · '+short(s.title,22),'close:'+s.ref)]);
   return display(keys.length?'اختر حصة فريقك للمراجعة. يستطيع مدرب الفريق المسؤول إنهاء حصة واحدة بعد اكتمال الحضور.':'لا توجد حصة مفتوحة لك اليوم.',[...keys,home()]);
  }
  if(!/^[a-f0-9]{32}$/.test(ref))return deny();
  const info=await callRpc<{title:string;n:number;done:boolean;day:string;error?:string;missing?:number}>('shooter_coach_close_v1',{p_chat:chatId,p_ref:ref,p_confirm:op==='confirmclose'}).catch(()=>null);
  if(!info)return display('تعذّر التحقق من حالة الحصة. راجع تدريبات اليوم.',[[btn('تدريبات اليوم','d:trainings')],home()]);
  if(info.error==='incomplete')return display(info.missing?'الحضور الناقص · '+info.missing+' لاعب. أكمل التسجيل أولًا.':'لا يوجد لاعبون نشطون لهذه الحصة.',[[btn('تسجيل الحضور','sessions')],home()]);
  if(info.error)return display('الحصة مغلقة أو لا تتوفر لك صلاحية إنهائها.',[home()]);
  const header=short(info.title,80)+' · '+info.day+'\nسجلات الحضور المكتملة · '+info.n;
  if(info.done)return display('✅ تم إنهاء الحصة.\n'+header,[home()]);
  return display(header+'\nبعد الإنهاء لن تتمكن من تعديل الحضور من البوت.',[[btn('تأكيد إنهاء الحصة','confirmclose:'+ref)],home()]);
 }
 if(!canRecord(role)||(op==='schedule'&&role==='receptionist'))return deny();
 if(op==='guide')return display('اختر حصة اليوم ثم اضغط اسم اللاعب وحدّد حاضر أو غائب أو بعذر. يمكنك تحديد الغائبين وأصحاب الأعذار أولًا ثم اختيار «الباقون حاضرون». راجع التغييرات واضغط تأكيد الحفظ. تنتهي المسودة بعد ٢٠ دقيقة.'+(role==='receptionist'?'\nالسجلات المحفوظة لا يمكن تعديلها من حساب الاستقبال.':''),[[btn('تسجيل الحضور','sessions')],home()]);
 if(!['schedule','sessions','open','pick','present','absent','excused','undo','fill','review','page','cancel','save'].includes(op))return display('افتح قائمة جديدة.',[home()]);
 const retry=[btn('فتح الحصص من جديد','sessions')];
 let v:View|null=null;
 try{v=await callRpc<View>('shooter_rollcall_v1',{p_chat:chatId,p_op:op,p_ref:ref,p_index:i});}catch{}
 if(!v)return display('تعذّر تأكيد النتيجة. افتح الحصة مجددًا وراجع حالاتها قبل تكرار المحاولة.',[retry,home()]);
 if(v.error){
  const msgs:Record<string,string>={create_only:'يتيح حساب الاستقبال إضافة سجلات جديدة فقط.',denied:'الحساب لا يملك صلاحية الحضور.',empty:'لا يوجد لاعبون نشطون مؤهلون للحصة.',expired:'تم استخدام الزر أو انتهت صلاحية المسودة.',unavailable:'الحصة غير متاحة أو مغلقة.',changed:'تغيّرت سجلات الحصة. راجع أحدث نسخة قبل الحفظ.',review:'راجع التغييرات أولًا.'};
  return display(msgs[v.error]||'تعذّر تنفيذ الطلب.',[retry,home()]);
 }
 if(v.cancelled)return display('أُلغيت المسودة دون حفظ.',[retry,home()]);
 if(v.saved!=null)return display('✅ تم حفظ '+v.saved+' من سجلات الحضور.\n'+v.title+' · '+v.date,[retry,home()]);
 if(v.teams)return display('📅 جدول الفرق الأسبوعي\n'+(v.teams.map(t=>[t.name,(t.days||[]).join('، '),t.time].filter(Boolean).join(' · ')).join('\n\n')||'لا توجد فرق متاحة.')+'\n\nالجدول الأسبوعي لا يعني أن الحصة أُنشئت فعليًا.',[retry,home()]);
 if(v.sessions){
  const open=v.sessions.filter(s=>s.status==='scheduled');
  const closed=v.sessions.filter(s=>s.status!=='scheduled').map(s=>short(s.team)+' · '+(s.status==='completed'?'مكتملة':'ملغاة'));
  return display(['📋 حصص اليوم · '+v.date,open.length?'اختر حصة لتسجيل الحضور.':'لا توجد حصة مفتوحة لك اليوم. تأكد من إنشاء الحصة في لوحة شوتر يوم التدريب.',...closed].join('\n'),[...open.map(s=>[btn(short(s.team,22)+' · '+short(s.title,24)+' '+(s.time||''),'open:'+s.ref)]),...(role==='receptionist'?[]:[[btn('جدول الفرق','schedule')]]),home()]);
 }
 const all=v.people||[], token=v.token;
 if(!token||!all.length)return display('تعذّر تحميل القائمة.',[retry,home()]);
 const key=(title:string,code:string,j=0)=>btn(title,code+':'+token+':'+j);
 const pending=all.filter(p=>p.change);
 const status=(p:PlayerRow)=>p.change||p.status||'';
 const count=(s:string)=>all.filter(p=>status(p)===s).length;
 const title=short(v.title||'',76)+' · '+v.date;
 const summary='حاضر '+count('present')+' · غائب '+count('absent')+' · بعذر '+count('excused')+' · دون تسجيل '+count('');
 if(op==='pick'&&all[i]){
  const p=all[i];
  if(role==='receptionist'&&p.status)return display('هذا السجل محفوظ مسبقًا. يمكن للاستقبال إضافة حضور جديد فقط.',[[key('العودة للقائمة','page',i)]]);
  return display([title,player(p),labels[status(p)]||'غير مسجل','اختر الحالة ثم راجع قبل الحفظ.'].join('\n'),[
   [key(labels.present,'present',i),key(labels.absent,'absent',i),key(labels.excused,'excused',i)],
   [key('تراجع عن تعديل اللاعب','undo',i),key('القائمة','page',i)]]);
 }
 const review=op==='review';
 const list=review?pending:all;
 const size=review?12:7;
 const from=Math.min(Math.floor(i/size)*size,Math.max(0,Math.floor((list.length-1)/size)*size));
 const visible=list.slice(from,from+size);
 const keys:Key[][]=[];
 let body=[title,summary,'تغييرات لم تُحفظ · '+pending.length].join('\n');
 if(review){
  body+='\n\n'+visible.map(p=>player(p)+' · '+(labels[p.status||'']||'دون تسجيل')+' إلى '+labels[p.change||'']).join('\n');
 }else{
  body+='\nاختر اسم اللاعب لتعديل حالته. النجمة تعني تعديلًا مؤقتًا.';
  visible.forEach((p,k)=>keys.push([key((p.change?'✳ ':'')+player(p)+' · '+(labels[status(p)]||'غير مسجل'),'pick',from+k)]));
 }
 const nav:Key[]=[];
 if(from)nav.push(key('السابق',review?'review':'page',from-size));
 if(from+size<list.length)nav.push(key('التالي',review?'review':'page',from+size));
 if(nav.length){body+='\nصفحة '+(from/size+1)+' من '+Math.ceil(list.length/size);keys.push(nav)}
 if(review){
  if(pending.length&&from+size>=list.length)keys.push([key('تأكيد حفظ جميع التغييرات ('+pending.length+')','save')]);
  keys.push([key('العودة للتعديل','page')]);
 }else{
  if(count(''))keys.push([key('الباقون حاضرون ('+count('')+')','fill')]);
  if(pending.length)keys.push([key('مراجعة قبل الحفظ ('+pending.length+')','review')]);
 }
 keys.push([key('إلغاء المسودة','cancel')]);
 return display(body,keys);
}

Deno.serve(async (req) => {
  const secretHeader = req.headers.get("X-Telegram-Bot-Api-Secret-Token");
  const dispatchSecretHeader = req.headers.get("X-Shooter-Dispatch-Secret");
  const fromTelegram=await isAuthorizedWebhookSecret(secretHeader);
  if (!fromTelegram && !(await isAuthorizedDispatch(dispatchSecretHeader))) {
    return new Response("unauthorized", { status: 401 });
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response("bad request", { status: 400 });
  }

  if (payload.action === "flush_registration_notifications") {
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  if (!fromTelegram) return new Response("unauthorized", {status:401});
  const callbackQuery = payload.callback_query as TelegramCallbackQuery | undefined;
  if (callbackQuery?.data?.startsWith('rc:')) {
    const msg=callbackQuery.message;
    if (msg?.chat.type!=='private' ||
        !msg.chat.id || msg.chat.id<=0 || callbackQuery.from?.id!==msg.chat.id)
      return Response.json({ok:true});
    await answerCallbackQuery(callbackQuery.id).catch(()=>{});
    await rollView(msg.chat.id,callbackQuery.data.slice(3),msg.message_id);
    return Response.json({ok:true});
  }
  if (callbackQuery) {
    const c=callbackQuery.message?.chat;
    if(c?.type!=='private'||c.id<=0||callbackQuery.from?.id!==c.id)return Response.json({ok:true});
    if(await handleParentCallback(callbackQuery))return Response.json({ok:true});
    const old:Record<string,string>={'training:complete:today':'finish','coach:today':'sessions','coach:attendance':'d:stats','menu:overview':'d:summary'};
    if(callbackQuery.data&&Object.hasOwn(old,callbackQuery.data)){
      await answerCallbackQuery(callbackQuery.id).catch(()=>{});
      await rollView(c.id,old[callbackQuery.data],callbackQuery.message?.message_id);
      return Response.json({ok:true});
    }
    if((await fetchTelegramIdentity(c.id))?.role==='manager')
      await handleManagerCallback(callbackQuery);
    else await answerCallbackQuery(callbackQuery.id,'افتح القائمة من جديد.').catch(()=>{});
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  const message = payload.message as TelegramMessage | undefined;
  if (!message) return new Response(JSON.stringify({ ok: true }), { status: 200 });

  const chatId = message.chat.id;
  const chatType = message.chat.type;
  if (chatType !== "private" || !Number.isSafeInteger(chatId) || chatId<=0 || message.from?.id!==chatId || message.from.is_bot || message.forward_origin || message.forward_date || message.via_bot) return new Response(JSON.stringify({ ok: true }), { status: 200 });

  if (/^\/link(?:@\w+)?(?:\s|$)/i.test((message.text ?? "").trim())) {
    await handlePrivateLink(message);
    return Response.json({ok:true});
  }
  if ((message.text ?? "").trim() === "/whoami") {
    await sendMessage(chatId, `معرّف المحادثة: ${chatId}`);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  const action=command(message.text||'');
  if(action){
    await rollView(chatId,action);
    return Response.json({ok:true});
  }
  const telegramIdentity=await fetchTelegramIdentity(chatId);
  if (telegramIdentity?.role==='manager' && telegramIdentity.user_id) {
    let inputText = message.text ?? "";
    if (!inputText && message?.voice) {
      const voiceMessage = message.voice;
      const transcribed = await telegramVoiceToText(voiceMessage);
      if (!transcribed) {
        await sendMessage(chatId, "تعذر تحويل الرسالة الصوتية إلى نص.");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      inputText = transcribed;
    }
    const voiceAction=command(inputText);
    if(voiceAction)await rollView(chatId,voiceAction);
    else await handleManagerCommand(chatId, inputText);
    return Response.json({ok:true});
  }
  await rollView(chatId,'home',undefined,telegramIdentity);
  return Response.json({ok:true});
});
