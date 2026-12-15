import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import vm from "node:vm";

const source = readFileSync(new URL("../supabase/functions/delete-player-file/index.ts", import.meta.url), "utf8");
async function run(storageError, rowError) {
  let handler, rowDeletes = 0, storageDeletes = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "manager-test" } } }) },
    from(table) {
      const q = {
        select: () => q, eq: () => q,
        maybeSingle: async () => ({ data: table === "staff" ? { id: "staff-test", role: "manager", status: "active" } : { id: "doc-test", player_id: "player-test", file_path: "player-test/test.pdf" } }),
        delete: () => { rowDeletes++; return { eq: async () => ({ error: rowError }) }; }
      };
      return q;
    },
    storage: { from: () => ({ remove: async () => { storageDeletes++; return { error: storageError }; } }) }
  };
  const script = ts.transpileModule(source.replace(/^import .*;$/m, ""), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  vm.runInNewContext(script, { createClient: () => client, Deno: { env: { get: () => "mock-only" }, serve: fn => { handler = fn; } }, Request, Response, console });
  const response = await handler(new Request("https://test.invalid", { method: "POST", headers: { Authorization: "Bearer mock" }, body: JSON.stringify({ documentId: "doc-test" }) }));
  return { status: response.status, body: await response.json(), rowDeletes, storageDeletes };
}
test("storage failure preserves document row and returns error", async () => {
  const r = await run({ message: "simulated storage failure" }, null);
  assert.equal(r.status, 502);
  assert.equal(r.rowDeletes, 0);
  assert.equal(r.storageDeletes, 1);
  assert.notEqual(r.body.success, true);
});
test("successful deletion removes both objects", async () => {
  const r = await run(null, null);
  assert.equal(r.status, 200);
  assert.equal(r.rowDeletes, 1);
  assert.equal(r.body.success, true);
});
test("database failure after storage deletion never reports success", async () => {
  const r = await run(null, { message: "simulated database failure" });
  assert.equal(r.status, 500);
  assert.equal(r.rowDeletes, 1);
  assert.notEqual(r.body.success, true);
});
