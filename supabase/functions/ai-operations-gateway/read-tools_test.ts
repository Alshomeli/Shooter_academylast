import { canRead, normalizeName, pageInput } from "./read-tools.ts";
Deno.test("role boundaries", () => {
  if (canRead("list_unpaid_subscriptions","coach") || canRead("search_players","parent") || canRead("constructor","manager")) throw new Error("access leak");
  if (!canRead("list_unpaid_subscriptions","accountant") || !canRead("search_players","coach")) throw new Error("unexpected denial");
});
Deno.test("Arabic spelling", () => {
  if (normalizeName("أَحمد علي") !== normalizeName("احمد على")) throw new Error("normalization failed");
});
Deno.test("page limits", () => {
  let denied = false;
  try { pageInput({limit:51}); } catch { denied=true; }
  if (!denied) throw new Error("unbounded page");
});
