// Pure helpers for the renewal-notifications dispatcher.
// Kept dependency-free so they can be unit-tested with `node --test`.

export type Channel = "whatsapp" | "telegram";

export function fixedEqual(a: string, b: string): boolean {
  const aa = new TextEncoder().encode(a);
  const bb = new TextEncoder().encode(b);
  if (aa.length !== bb.length || aa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) diff |= aa[i] ^ bb[i];
  return diff === 0;
}

export function parseDispatchRequest(body: unknown):
  | { channel: Channel; limit: number }
  | { error: string } {
  if (!body || typeof body !== "object") return { error: "invalid_body" };
  const b = body as Record<string, unknown>;
  if (b.channel !== "whatsapp" && b.channel !== "telegram") {
    return { error: "invalid_channel" };
  }
  const rawLimit = typeof b.limit === "number" ? Math.floor(b.limit) : 50;
  const limit = Math.max(1, Math.min(rawLimit, 100));
  return { channel: b.channel, limit };
}

// Standard Bahrain IBAN format and ISO checksum. Never substitute a fallback.
export function normalizeRenewalIban(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const iban = value.replace(/\s+/g, "").toUpperCase();
  if (!/^BH\d{2}[A-Z]{4}[A-Z0-9]{14}$/.test(iban)) return null;
  const numeric = (iban.slice(4) + iban.slice(0, 4))
    .replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
  return BigInt(numeric) % 97n === 1n ? iban : null;
}

// Inputs come from the server-side claim, after unsettled amounts are revalidated.
export function renewalWhatsAppParams(payload: {
  parent_name?: unknown;
  due_date?: unknown;
  total_amount?: unknown;
}, configuredIban: unknown): [string, string, string, string] | null {
  const name = typeof payload.parent_name === "string"
    ? payload.parent_name.replace(/\s+/g, " ").trim() : "";
  const due = typeof payload.due_date === "string" ? payload.due_date : "";
  const amount = String(payload.total_amount ?? "");
  const iban = normalizeRenewalIban(configuredIban);
  if (!iban || !name || !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
      !/^\d{1,9}(?:\.\d{1,3})?$/.test(amount) || Number(amount) <= 0) return null;
  return [name, due, Number(amount).toFixed(3), iban];
}

export function buildWhatsAppTemplatePayload(args: {
  to: string;
  templateName: string;
  language: string;
  params: string[];
}): Record<string, unknown> {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: args.to,
    type: "template",
    template: {
      name: args.templateName,
      language: { code: args.language },
      components: [
        {
          type: "body",
          parameters: args.params.map((text) => ({ type: "text", text })),
        },
      ],
    },
  };
}

export function buildTelegramPayload(args: {
  chatId: string;
  text: string;
}): Record<string, unknown> {
  return {
    chat_id: args.chatId,
    text: args.text,
    disable_web_page_preview: true,
  };
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export interface ProviderStatusEvent {
  providerMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp: string | null;
}

// Extract message status events from a WhatsApp Cloud API webhook body.
export function parseWhatsAppStatuses(body: unknown): ProviderStatusEvent[] {
  const events: ProviderStatusEvent[] = [];
  const entries = (body as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return events;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const statuses =
        (change as { value?: { statuses?: unknown[] } })?.value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const s of statuses) {
        const st = s as { id?: unknown; status?: unknown; timestamp?: unknown };
        if (typeof st.id !== "string" || typeof st.status !== "string") {
          continue;
        }
        if (!["sent", "delivered", "read", "failed"].includes(st.status)) {
          continue;
        }
        const ts = typeof st.timestamp === "string"
          ? Number.parseInt(st.timestamp, 10)
          : NaN;
        events.push({
          providerMessageId: st.id,
          status: st.status as ProviderStatusEvent["status"],
          timestamp: Number.isFinite(ts)
            ? new Date(ts * 1000).toISOString()
            : null,
        });
      }
    }
  }
  return events;
}

export async function verifyMetaSignature(args: {
  appSecret: string;
  rawBody: Uint8Array;
  signatureHeader: string | null;
}): Promise<boolean> {
  if (!args.appSecret || !args.signatureHeader) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(args.signatureHeader.trim());
  if (!match) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(args.appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, args.rawBody);
  const hex = [...new Uint8Array(mac)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return fixedEqual(hex, match[1].toLowerCase());
}
