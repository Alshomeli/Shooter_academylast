import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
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
} from "../supabase/functions/renewal-notifications-dispatch/core.ts";

test("dispatch request validation and limit clamp", () => {
  assert.deepEqual(parseDispatchRequest({ channel: "whatsapp", limit: 500 }),
    { channel: "whatsapp", limit: 100 });
  assert.deepEqual(parseDispatchRequest({ channel: "telegram" }),
    { channel: "telegram", limit: 50 });
  assert.equal(parseDispatchRequest({ channel: "sms" }).error, "invalid_channel");
  assert.equal(parseDispatchRequest(null).error, "invalid_body");
});

test("whatsapp template payload carries params in order", () => {
  const p = buildWhatsAppTemplatePayload({
    to: "97310000001",
    templateName: "shooter_subscription_balance_ar_v3",
    language: "ar",
    params: ["ولي أمر", "2026-12-22", "45.000", "BH05TEST00000000000001"],
  });
  assert.equal(p.messaging_product, "whatsapp");
  assert.equal(p.type, "template");
  assert.equal(p.template.name, "shooter_subscription_balance_ar_v3");
  assert.deepEqual(
    p.template.components[0].parameters.map((x) => x.text),
    ["ولي أمر", "2026-12-22", "45.000", "BH05TEST00000000000001"],
  );
});

test("telegram payload disables link preview", () => {
  const p = buildTelegramPayload({ chatId: "123", text: "تذكير" });
  assert.equal(p.chat_id, "123");
  assert.equal(p.disable_web_page_preview, true);
});

test("retryable statuses are transient only", () => {
  assert.equal(isRetryableHttpStatus(429), true);
  assert.equal(isRetryableHttpStatus(503), true);
  assert.equal(isRetryableHttpStatus(408), true);
  assert.equal(isRetryableHttpStatus(400), false);
  assert.equal(isRetryableHttpStatus(401), false);
});

test("whatsapp status webhook parsing filters unknown states", () => {
  const events = parseWhatsAppStatuses({
    entry: [{
      changes: [{
        value: {
          statuses: [
            { id: "wamid.1", status: "delivered", timestamp: "1797652800" },
            { id: "wamid.2", status: "read", timestamp: "1797652860" },
            { id: "wamid.3", status: "played", timestamp: "1797652860" },
            { status: "sent" },
          ],
        },
      }],
    }],
  });
  assert.equal(events.length, 2);
  assert.equal(events[0].providerMessageId, "wamid.1");
  assert.equal(events[0].status, "delivered");
  assert.ok(events[0].timestamp.endsWith("Z"));
  assert.deepEqual(parseWhatsAppStatuses(null), []);
  assert.deepEqual(parseWhatsAppStatuses({}), []);
});

test("meta signature verification accepts valid and rejects tampered", async () => {
  const secret = "test-app-secret";
  const body = new TextEncoder().encode(JSON.stringify({ hello: "world" }));
  const sig = "sha256=" +
    createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(await verifyMetaSignature({
    appSecret: secret, rawBody: body, signatureHeader: sig,
  }), true);
  const tampered = new TextEncoder().encode(JSON.stringify({ hello: "mars" }));
  assert.equal(await verifyMetaSignature({
    appSecret: secret, rawBody: tampered, signatureHeader: sig,
  }), false);
  assert.equal(await verifyMetaSignature({
    appSecret: "", rawBody: body, signatureHeader: sig,
  }), false);
  assert.equal(await verifyMetaSignature({
    appSecret: secret, rawBody: body, signatureHeader: "sha256=xyz",
  }), false);
});

test("fixedEqual", () => {
  assert.equal(fixedEqual("abc", "abc"), true);
  assert.equal(fixedEqual("abc", "abd"), false);
  assert.equal(fixedEqual("", ""), false);
  assert.equal(fixedEqual("abc", "abcd"), false);
});

test("renewal params use the revalidated family total and do not expose players", () => {
  const family = { parent_name: "ولي  أمر", due_date: "2026-12-22", total_amount: 25.375, names_text: "لاعب خاص" };
  assert.deepEqual(renewalWhatsAppParams(family, "BH05TEST00000000000001"), ["ولي أمر", "2026-12-22", "25.375", "BH05TEST00000000000001"]);
  assert.deepEqual(renewalWhatsAppParams({...family, total_amount: "45.0"}, "BH05TEST00000000000001"), ["ولي أمر", "2026-12-22", "45.000", "BH05TEST00000000000001"]);
  assert.deepEqual(renewalWhatsAppParams({...family, parent_name: "ولي أمر ثانٍ", total_amount: "35.50"}, "BH05TEST00000000000001"), ["ولي أمر ثانٍ", "2026-12-22", "35.500", "BH05TEST00000000000001"]);
  for (const data of [{...family,total_amount:0},{...family,total_amount:"10.1234"},{...family,parent_name:" "},{...family,due_date:null}]) {
    assert.equal(renewalWhatsAppParams(data, "BH05TEST00000000000001"), null);
  }
});

test("configured IBAN is normalized and invalid or missing account data fails closed", () => {
  const valid = "BH05TEST00000000000001";
  assert.equal(normalizeRenewalIban(valid.replace(/^(.{4})(.{4})/, "$1 $2 ").toLowerCase()), valid);
  assert.equal(normalizeRenewalIban(valid.slice(0, -1)+"2"), null);
  assert.equal(normalizeRenewalIban(""), null);
  assert.equal(renewalWhatsAppParams({parent_name:"ولي أمر",due_date:"2026-12-22",total_amount:25}, undefined), null);
});
