/* global console, process, URL */
// P2-02 A2 install runner CLI: real child processes, synthetic managed-session-live target, no database.
// Every child runs with a preload that records any outbound socket connect (and refuses it) into a side file, so
// "network 0" is checked in the CLI process itself while stdout carries one JSON line and stderr stays empty.
// Covers exit codes and records of plan, valid dry-run, invalid inputs and the DSN password decoding.
// Run: node tests/postgres/a2-install-run-cli.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = fileURLToPath(new URL("../../scripts/postgres/a2-install-run.ts", import.meta.url));
const guard = "data:text/javascript," + encodeURIComponent([
  'import net from "node:net";',
  'import { writeFileSync } from "node:fs";',
  "let attempts = 0;",
  'net.Socket.prototype.connect = function () { attempts++; process.nextTick(() => this.destroy(new Error("network blocked in CLI test"))); return this; };',
  'process.on("exit", () => writeFileSync(process.env.A2_CLI_SOCKET_FILE, String(attempts)));',
].join("\n"));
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
const scratch = mkdtempSync(join(tmpdir(), "a2-cli-"));
let runs = 0;
function run(args, env, secrets = [secret]) {
  const socketFile = join(scratch, "sockets-" + ++runs);
  const child = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", guard, cli, ...args],
    { cwd: root, env: { ...keep, ...env, A2_CLI_SOCKET_FILE: socketFile }, encoding: "utf8", windowsHide: true, timeout: 60000 });
  // One JSON line on stdout, nothing on stderr (no URIError, no stack, no value).
  const lines = child.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 1, child.stdout);
  assert.equal(child.stderr, "", "stderr must be empty");
  const attempts = Number(readFileSync(socketFile, "utf8"));
  for (const value of [...secrets, env.DREAM_A2_INSTALL_URL, "CLI-TEST"].filter(Boolean)) {
    assert.equal(child.stdout.includes(value), false, "secret in output");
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

// DSN password decoding: one parse for plan, dry-run and apply, before any connection.
const withPassword = raw => ({ ...base, DREAM_A2_INSTALL_URL: base.DREAM_A2_INSTALL_URL.replace(secret, raw) });
for (const [name, raw] of [["bad percent escape", "Pw%zz9"], ["truncated escape", "Pw%4"], ["invalid UTF-8", "Pw%C3%28"],
  ["encoded control character", "Pw%0A1"]]) {
  const env = withPassword(raw);
  const planned = run(["plan"], env, [raw]);
  assert.deepEqual([planned.status, planned.record.ok, planned.record.code, planned.attempts], [1, false, "A2_INSTALL_TARGET", 0], name);
  results[name + " plan"] = planned;
  for (const mode of ["dry-run", "apply"]) {
    // Approval values from the valid plan: only the DSN differs, and the DSN alone must stop it.
    const result = run([mode], { ...env, DREAM_A2_INSTALL_TARGET_HASH: plan.record.targetHash, DREAM_A2_INSTALL_APPROVAL_HASH: plan.record.approvalHash }, [raw]);
    assert.deepEqual([result.status, result.record.ok, result.record.code, result.record.outcome, result.record.submitted, result.attempts],
      [1, false, "A2_INSTALL_TARGET", "not-applied", false, 0], name + " " + mode);
    results[name + " " + mode] = result;
  }
}
// Raw control characters the URL parser would silently drop (tab/CR/LF anywhere) or trim (C0 and space at either end):
// refused on the raw text before the URL parser and the shared check, in every mode.
const url = base.DREAM_A2_INSTALL_URL;
const rawCases = {
  "raw LF in password": url.replace(secret, "CliOnly\nPw9876"),
  "raw CR in password": url.replace(secret, "CliOnly\rPw9876"),
  "raw tab in password": url.replace(secret, "CliOnly\tPw9876"),
  "raw CRLF in password": url.replace(secret, "CliOnly\r\nPw9876"),
  "raw tab in host": url.replace(host, "aws-0-test\t-region-1.pooler.supabase.com"),
  "raw LF in host": url.replace(host, "aws-0-test-region-1.pooler.\nsupabase.com"),
  "raw CR in host": url.replace(host, "aws-0-test-region-1\r.pooler.supabase.com"),
  "leading C0 control": "\u0001" + url,
  "leading space": " " + url,
  "trailing space": url + " ",
  "trailing tab": url + "\t",
  "trailing LF": url + "\n",
  "trailing DEL": url + "\u007f",
};
for (const [name, dsn] of Object.entries(rawCases)) {
  // The parser-normalized form of each of these would equal the approved DSN, so the approved hashes are supplied too.
  const env = { ...approved, DREAM_A2_INSTALL_URL: dsn };
  for (const mode of ["plan", "dry-run", "apply"]) {
    const result = run([mode], env, [secret, dsn.trim()]);
    assert.deepEqual([result.status, result.record.ok, result.record.code, result.record.outcome, result.record.submitted ?? false, result.attempts],
      [1, false, "A2_INSTALL_TARGET", "not-applied", false, 0], name + " " + mode);
    results[name + " " + mode] = result;
  }
}

// A correctly encoded password (@ / : % and UTF-8) passes plan and dry-run with the same hashes (the password is not hashed);
// apply reaches the network once with it (blocked here; the PG17 test logs in with such a password for real).
const decoded = "p@ss/w:ö%rd";
const encoded = withPassword(encodeURIComponent(decoded));
const encodedPlan = run(["plan"], encoded, [decoded]);
assert.deepEqual([encodedPlan.status, encodedPlan.record.targetHash, encodedPlan.record.approvalHash, encodedPlan.attempts],
  [0, plan.record.targetHash, plan.record.approvalHash, 0]);
const encodedApproved = { ...encoded, DREAM_A2_INSTALL_TARGET_HASH: plan.record.targetHash, DREAM_A2_INSTALL_APPROVAL_HASH: plan.record.approvalHash };
const encodedDry = run(["dry-run"], encodedApproved, [decoded]);
assert.deepEqual([encodedDry.status, encodedDry.record.ok, encodedDry.record.code, encodedDry.attempts], [0, true, "A2_INSTALL_DRY_RUN", 0]);
const encodedApply = run(["apply"], encodedApproved, [decoded]);
assert.deepEqual([encodedApply.status, encodedApply.record.code, encodedApply.record.submitted, encodedApply.attempts], [1, "A2_INSTALL_CONNECT", false, 1]);
Object.assign(results, { "encoded password plan": encodedPlan, "encoded password dry-run": encodedDry, "encoded password apply (socket blocked)": encodedApply });
rmSync(scratch, { recursive: true, force: true });

console.log(JSON.stringify({ stage: "a2-install-run-cli", results: Object.fromEntries(Object.entries(results)
  .map(([name, r]) => [name, { exit: r.status, ok: r.record.ok, code: r.record.code, submitted: r.record.submitted ?? null, sockets: r.attempts }])) }));
