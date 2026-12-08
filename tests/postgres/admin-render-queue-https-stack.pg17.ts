// ADMIN-RENDER-QUEUE-HTTPS-CANDIDATE-1208. Run:
//   node --conditions=react-server --import tsx tests/postgres/admin-render-queue-https-stack.pg17.ts
// Reuses the reviewed T358 owned PG17 + PostgREST fixture without changing it: v2 is installed
// before PostgREST starts (so the T358 list/detail checks run with v2 present), verified while
// PostgREST runs, and removed before T358's own v1 removal and ACL/row comparison.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";

const runner = new URL("./t358-project-https-read-schema.pg17.ts", import.meta.url);
const source = readFileSync(runner, "utf8").replaceAll("\r\n", "\n");
const gitBlob = createHash("sha1").update(`blob ${Buffer.byteLength(source)}\0`).update(source).digest("hex");
assert.equal(gitBlob, "b692f16f2ce75ec41ce00c1119ae7c54b8c8d092", "T358 fixture changed; review the render queue seams");
const installSeam = "  await checkInstallation(control);\n";
const removalSeam = "  await checkRemoval(control, direct);\n";
assert.equal(source.split(installSeam).length, 2);
assert.equal(source.split(removalSeam).length, 2);
const combined = source
  .replace(installSeam, `${installSeam}
  const { renderQueueScenario } = await import("./admin-render-queue-https-scenario.ts");
  const renderQueue = renderQueueScenario({
    ids: { a, b, blocked, first, second, another, archived, excluded },
    asInstaller,
    sign: (id, iss) => token(id, iss ? { iss, exp: Math.floor(Date.now() / 1000) + 900 } : { exp: Math.floor(Date.now() / 1000) + 900 }),
    removeV1: remove,
  });
  await renderQueue.installAndSeed(control);
`)
  .replace(removalSeam, `  await renderQueue.verify(origin, control, direct);
  await renderQueue.removeAndRoundTrip(control);
${removalSeam}`);
const hook = registerHooks({
  load(url, context, next) {
    if (url !== runner.href) return next(url, context);
    return { format: "module", shortCircuit: true, source: stripTypeScriptTypes(combined) };
  },
});
try {
  await import(runner.href);
} finally {
  hook.deregister();
}
