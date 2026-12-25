// Renewal notifications dispatcher (Shooter test first).
//
// Two entry points on one function (verify_jwt is off because Meta calls
// the webhook directly; every path authenticates itself):
//  - POST {channel, limit} with Authorization: Bearer <service_role key>
//    claims queued outbox rows and sends them. Disabled unless
//    RENEWAL_NOTIFICATIONS_ENABLED=true and provider env is configured.
//  - GET/POST WhatsApp webhook: verification challenge + HMAC-signed
//    delivery status events, recorded via provider-status RPC.
//
// Responses contain counts only; recipients and payloads are never echoed.

import {
  buildTelegramPayload,
  buildWhatsAppTemplatePayload,
  fixedEqual,
  isRetryableHttpStatus,
  parseDispatchRequest,
  parseWhatsAppStatuses,
  renewalWhatsAppParams,
  normalizeRenewalIban,
  verifyMetaSignature,
} from "./core.ts";
import { isMetaAttachmentUrl, receiptImageType, receiptReplies, type ReceiptReply } from "./receipt-reply.ts";

const env = (k: string) => Deno.env.get(k)?.trim() ?? "";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`rpc_${name}_http_${res.status}`);
  return data;
}

interface ClaimedRow {
  id: string;
  claim_token: string;
  channel: string;
  recipient: string | null;
  payload: {
    message_ar?: string;
    parent_name?: unknown;
    due_date?: unknown;
    total_amount?: unknown;
  };
}

async function getRenewalIban(): Promise<string | null> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const url = new URL("/rest/v1/academy_settings", env("SUPABASE_URL"));
  url.searchParams.set("select", "benefit_iban");
  url.searchParams.set("id", "eq.settings-1");
  const res = await fetch(url, {
    headers: { apikey: key, authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const rows = await res.json().catch(() => null);
  return Array.isArray(rows) && rows.length === 1
    ? normalizeRenewalIban(rows[0]?.benefit_iban) : null;
}

async function sendWhatsApp(row: ClaimedRow, iban: string): Promise<
  { ok: true; providerId: string } | { ok: false; code: string; retryable: boolean }
> {
  const params = renewalWhatsAppParams(row.payload, iban);
  if (!params) return { ok: false, code: "invalid_renewal_template_data", retryable: false };
  const version = env("WHATSAPP_GRAPH_VERSION") || "v21.0";
  const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
  const res = await fetch(
    `https://graph.facebook.com/${version}/${phoneId}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${env("WHATSAPP_ACCESS_TOKEN")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(buildWhatsAppTemplatePayload({
        to: row.recipient ?? "",
        templateName: env("WHATSAPP_TEMPLATE_NAME"),
        language: env("WHATSAPP_TEMPLATE_LANGUAGE") || "ar",
        params,
      })),
      signal: AbortSignal.timeout(15000),
    },
  );
  const data = await res.json().catch(() => null) as
    | { messages?: { id?: string }[]; error?: { code?: number } }
    | null;
  if (res.ok && data?.messages?.[0]?.id) {
    return { ok: true, providerId: data.messages[0].id };
  }
  const code = data?.error?.code
    ? `whatsapp_error_${data.error.code}`
    : `whatsapp_http_${res.status}`;
  return { ok: false, code, retryable: isRetryableHttpStatus(res.status) };
}

async function sendTelegram(row: ClaimedRow): Promise<
  { ok: true; providerId: string } | { ok: false; code: string; retryable: boolean }
> {
  const res = await fetch(
    `https://api.telegram.org/bot${env("TELEGRAM_BOT_TOKEN")}/sendMessage`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildTelegramPayload({
        chatId: row.recipient ?? "",
        text: row.payload.message_ar ?? "",
      })),
      signal: AbortSignal.timeout(15000),
    },
  );
  const data = await res.json().catch(() => null) as
    | { ok?: boolean; result?: { message_id?: number }; error_code?: number }
    | null;
  if (res.ok && data?.ok && data.result?.message_id) {
    return {
      ok: true,
      providerId: `telegram:${row.recipient}:${data.result.message_id}`,
    };
  }
  const code = data?.error_code
    ? `telegram_error_${data.error_code}`
    : `telegram_http_${res.status}`;
  return { ok: false, code, retryable: isRetryableHttpStatus(res.status) };
}

async function handleDispatch(req: Request): Promise<Response> {
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const auth = req.headers.get("authorization") ?? "";
  if (!serviceKey || !fixedEqual(auth, `Bearer ${serviceKey}`)) {
    return json({ error: "unauthorized" }, 401);
  }
  if (env("RENEWAL_NOTIFICATIONS_ENABLED") !== "true") {
    return json({ error: "disabled" }, 503);
  }
  const body = await req.json().catch(() => null);
  const parsed = parseDispatchRequest(body);
  if ("error" in parsed) return json({ error: parsed.error }, 400);

  let iban: string | null = null;
  if (parsed.channel === "whatsapp") {
    if (!env("WHATSAPP_ACCESS_TOKEN") || !env("WHATSAPP_PHONE_NUMBER_ID") ||
        env("WHATSAPP_TEMPLATE_NAME") !== "shooter_subscription_balance_ar_v3") {
      return json({ error: "whatsapp_not_configured" }, 503);
    }
    iban = await getRenewalIban();
    if (!iban) return json({ error: "payment_iban_not_configured" }, 503);
  } else if (!env("TELEGRAM_BOT_TOKEN")) {
    return json({ error: "telegram_not_configured" }, 503);
  }

  const claimed = await rpc("renewal_notification_claim", {
    p_channel: parsed.channel,
    p_limit: parsed.limit,
  }) as ClaimedRow[];

  let sent = 0;
  let failed = 0;
  let retryScheduled = 0;
  for (const row of claimed ?? []) {
    let result: Awaited<ReturnType<typeof sendWhatsApp>>;
    if (!row.recipient) {
      result = { ok: false, code: "recipient_missing", retryable: false };
    } else {
      try {
        result = parsed.channel === "whatsapp"
          ? await sendWhatsApp(row, iban ?? "")
          : await sendTelegram(row);
      } catch {
        result = { ok: false, code: "network_error", retryable: true };
      }
    }
    if (result.ok) {
      await rpc("renewal_notification_finish", {
        p_id: row.id,
        p_claim_token: row.claim_token,
        p_success: true,
        p_provider_message_id: result.providerId,
      });
      sent++;
    } else {
      await rpc("renewal_notification_finish", {
        p_id: row.id,
        p_claim_token: row.claim_token,
        p_success: false,
        p_error_code: result.code,
        p_retryable: result.retryable,
      });
      if (result.retryable) retryScheduled++;
      else failed++;
    }
  }
  return json({
    channel: parsed.channel,
    claimed: claimed?.length ?? 0,
    sent,
    failed,
    retry_scheduled: retryScheduled,
  });
}

const maxProofBytes = 5 * 1024 * 1024;
async function receiveProof(reply: ReceiptReply): Promise<boolean> {
  const intake = await rpc("reserve_whatsapp_receipt", {
    p_message_id:reply.messageId,p_reply_id:reply.replyId,p_media_id:reply.mediaId,p_sender_phone:reply.sender,
  });
  if (typeof intake!=="string" || !/^[0-9a-f-]{36}$/i.test(intake)) return false;
  try {
    const version = env("WHATSAPP_GRAPH_VERSION");
    if (!/^v[0-9]+\.[0-9]+$/.test(version)) throw new Error("provider_config");
    const phoneId=env("WHATSAPP_PHONE_NUMBER_ID");
    const headers={authorization:`Bearer ${env("WHATSAPP_ACCESS_TOKEN")}`};
    const meta = await fetch(`https://graph.facebook.com/${version}/${reply.mediaId}?phone_number_id=${phoneId}`,
      {headers,redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!meta.ok)throw new Error("media_metadata");
    const data=await meta.json();
    if(!isMetaAttachmentUrl(data.url)||!["image/jpeg","image/png"].includes(data.mime_type)||
       !Number.isFinite(Number(data.file_size))||Number(data.file_size)<=0||Number(data.file_size)>maxProofBytes) throw new Error("invalid_media");
    const res=await fetch(data.url,{headers,redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!res.ok||!res.body)throw new Error("media_download");
    const reader=res.body.getReader();
    const bytes=new Uint8Array(maxProofBytes);
    let length=0;
    try {
      for(;;){const next=await reader.read();if(next.done)break;
        if(next.value.byteLength>maxProofBytes-length)throw new Error("media_limit");
        bytes.set(next.value,length);length+=next.value.byteLength;}
    } finally {await reader.cancel().catch(()=>{});}
    const content=bytes.subarray(0,length);
    const mime=receiptImageType(content);
    if(!mime||mime!==data.mime_type)throw new Error("media_type");
    const path=intake+(mime==="image/png"?".png":".jpg");
    const key=env("SUPABASE_SERVICE_ROLE_KEY");
    const upload=await fetch(new URL(`/storage/v1/object/whatsapp-receipt-intake/${path}`,env("SUPABASE_URL")),{
      method:"POST",headers:{apikey:key,authorization:`Bearer ${key}`,"content-type":mime,"x-upsert":"true"},
      body:content,signal:AbortSignal.timeout(15000),
    });
    if(!upload.ok)throw new Error("private_upload");
    const saved=await rpc("finish_whatsapp_receipt",{p_intake:intake,p_object_path:path});
    if(saved!==true)throw new Error("finish_failed");
    return true;
  } catch {
    await rpc("finish_whatsapp_receipt",{p_intake:intake,p_object_path:null});
    return false;
  }
}
async function handleWebhook(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (mode === "subscribe" && env("WHATSAPP_VERIFY_TOKEN") &&
        fixedEqual(token, env("WHATSAPP_VERIFY_TOKEN"))) {
      return new Response(challenge, {
        status: 200,
        headers: { "content-type": "text/plain", "cache-control": "no-store" },
      });
    }
    return json({ error: "verification_failed" }, 403);
  }
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.byteLength > 262144) return json({ error: "too_large" }, 413);
  const valid = await verifyMetaSignature({
    appSecret: env("WHATSAPP_APP_SECRET"),
    rawBody: raw,
    signatureHeader: req.headers.get("x-hub-signature-256"),
  });
  if (!valid) return json({ error: "invalid_signature" }, 403);
  let body: unknown = null;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const events = parseWhatsAppStatuses(body);
  let recorded = 0;
  for (const ev of events) {
    const ok = await rpc("renewal_notification_provider_status", {
      p_provider_message_id: ev.providerMessageId,
      p_status: ev.status,
      p_at: ev.timestamp ?? new Date().toISOString(),
    });
    if (ok === true) recorded++;
  }
  let receipts=0;
  if(env("WHATSAPP_RECEIPTS_ENABLED")==="true" && env("WHATSAPP_ACCESS_TOKEN") &&
     /^v[0-9]+\.[0-9]+$/.test(env("WHATSAPP_GRAPH_VERSION"))) {
    for(const reply of receiptReplies(body,env("WHATSAPP_PHONE_NUMBER_ID"))) {
      if(await receiveProof(reply))receipts++;
    }
  }
  return json({ received: events.length, recorded, receipts });
}

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    if (req.method === "GET" || url.searchParams.has("hub.mode") ||
        req.headers.has("x-hub-signature-256")) {
      return await handleWebhook(req);
    }
    if (req.method === "POST") return await handleDispatch(req);
    return json({ error: "method_not_allowed" }, 405);
  } catch {
    return json({ error: "internal_error" }, 500);
  }
});
