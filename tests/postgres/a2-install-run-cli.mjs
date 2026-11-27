/* global console, process, URL */
// P2-02 A2 install runner CLI: real child processes, synthetic managed-session-live target, no database.
// Every child runs with a preload that records any outbound socket connect (and refuses it), so "network 0" is checked
// in the CLI process itself. Checks exit codes and the one-line JSON record of plan, valid dry-run and invalid inputs.
// Run: node tests/postgres/a2-install-run-cli.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = fileURLToPath(new URL("../../scripts/postgres/a2-install-run.ts", import.meta.url));
const guard = "data:text/javascript," + encodeURIComponent(`import net from "node:net";
let attempts = 0;
const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function () { attempts++; process.nextTick(() => this.destroy(new Error("network blocked in CLI test"))); return this; };
process.on("exit", () => process.stderr.write("A2_CLI_SOCKET_ATTEMPTS=" + attempts + "\\n"));
void original;`);
const ref = "abcdefghijklmnopqrst", host = "aws-0-test-region-1.pooler.supabase.com", secret = "CliOnlyPw9876";
const base = {
  DREAM_A2_INSTALL_URL: `postgresql://p102_migrate.${ref}:${secret}@${host}:5432/postgres`, DREAM_A2_INSTALL_PROJECT_REF: ref,
  DREAM_A2_INSTALL_SESSION_HOST: host, DREAM_A2_INSTALL_SESSION_PORT: "5432", DREAM_A2_INSTALL_SESSION_DATABASE: "postgres",
  DREAM_A2_INSTALL_SESSION_USERNAME: `p102_migrate.${ref}`, DREAM_A2_INSTALL_SESSION_ROLE: "p102_migrate",
  DREAM_A2_INSTALL_CA: "-----BEGIN CERTIFICATE-----\nCLI-TEST\n-----END CERTIFICATE-----\n",
  DREAM_A2_INSTALL_POLICY_ID: "style-dna-scene-private-v1", DREAM_A2_INSTALL_POLICY_EPOCH: "1",
  DREAM_A2_INSTALL_POLICY_DIGEST: "f0a14de1d712047dea81f9114ace0378be12846923b80f31718025156ba4f555",
};
const keep = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|TEMP|TMP|PATH)$/i.test(name)));
function run(args, env) {
  const child = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", guard, cli, ...args],
    { cwd: root, env: { ...keep, ...env }, encoding: "utf8", windowsHide: true, timeout: 60000 });
  const lines = child.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 1, child.stdout + child.stderr);
  const attempts = Number(/A2_CLI_SOCKET_ATTEMPTS=(\d+)/.exec(child.stderr)?.[1]);
  for (const value of [secret, env.DREAM_A2_INSTALL_URL, "CLI-TEST"].filter(Boolean)) {
    assert.equal(child.stdout.includes(value) || child.stderr.includes(value), false, "secret in output");
  }
  return { status: child.status, record: JSON.parse(lines[0]), attempts };
}

const results = {};
const plan = run(["plan"], base);
assert.deepEqual([plan.status, plan.record.ok, plan.record.code, plan.attempts], [0, true, "A2_INSTALL_PLAN", 0]);
results.plan = plan;
const approved = { ...base, DREAM_A2_INSTALL_TARGET_HASH: plan.record.targetHash, DREAM_A2_INSTALL_APPROVAL_HASH: plan.record.approvalHash };
const cases = {
  "dry-run valid": [["dry-run"], approved, 0, true, "A2_INSTALL_DRY_RUN"],
  "dry-run target hash": [["dry-run"], { ...approved, DREAM_A2_INSTALL_TARGET_HASH: "0".repeat(64) }, 1, false, "A2_INSTALL_TARGET"],
  "dry-run approval hash": [["dry-run"], { ...approved, DREAM_A2_INSTALL_APPROVAL_HASH: "f".repeat(64) }, 1, false, "A2_INSTALL_APPROVAL"],
  "dry-run port 6543": [["dry-run"], { ...approved, DREAM_A2_INSTALL_URL: approved.DREAM_A2_INSTALL_URL.replace(":5432/", ":6543/"),
    DREAM_A2_INSTALL_SESSION_PORT: "6543" }, 1, false, "A2_INSTALL_TARGET"],
  "dry-run no CA": [["dry-run"], { ...approved, DREAM_A2_INSTALL_CA: "" }, 1, false, "A2_INSTALL_CA"],
  "dry-run bad policy": [["dry-run"], { ...approved, DREAM_A2_INSTALL_POLICY_DIGEST: "x" }, 1, false, "A2_INSTALL_SOURCE"],
  // apply with a wrong approval hash refuses before any connection.
  "apply approval hash": [["apply"], { ...approved, DREAM_A2_INSTALL_APPROVAL_HASH: "f".repeat(64) }, 1, false, "A2_INSTALL_APPROVAL"],
  usage: [["dry-run", "extra"], approved, 1, false, "A2_INSTALL_USAGE"],
};
for (const [name, [args, env, status, ok, code]] of Object.entries(cases)) {
  const result = run(args, env);
  assert.deepEqual([result.status, result.record.ok, result.record.code, result.record.outcome, result.attempts], [status, ok, code, "not-applied", 0], name);
  if (code !== "A2_INSTALL_USAGE") assert.equal(result.record.submitted ?? false, false, name);
  if (name === "dry-run valid") {
    assert.deepEqual([result.record.targetHash, result.record.approvalHash, result.record.bundleSha256],
      [plan.record.targetHash, plan.record.approvalHash, plan.record.bundleSha256]);
  }
  results[name] = result;
}
// Positive control for the socket guard: a fully approved apply does try to connect (blocked here) and stays not-applied.
const control = run(["apply"], approved);
assert.deepEqual([control.status, control.record.ok, control.record.code, control.record.outcome, control.record.submitted, control.attempts],
  [1, false, "A2_INSTALL_CONNECT", "not-applied", false, 1]);
results["apply control (socket blocked)"] = control;
console.log(JSON.stringify({ stage: "a2-install-run-cli", results: Object.fromEntries(Object.entries(results)
  .map(([name, r]) => [name, { exit: r.status, ok: r.record.ok, code: r.record.code, submitted: r.record.submitted ?? null, sockets: r.attempts }])) }));
