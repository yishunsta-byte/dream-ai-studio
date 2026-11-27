import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// P2-02 A2 install bundle: the single entry point of apply steps 1-8 (Style DNA 0001-0005 already applied, bucket made
// through the Storage API). One text, run once in the installer's own session as ONE simple-protocol query (SQL editor run,
// `psql -f` with ON_ERROR_STOP, or pg `client.query(text)` without parameters). Order inside it:
//   identity check (database, installer, PG17) -> 0000_acl_gate.sql -> install GUCs -> approved package files, each in
//   its own BEGIN/COMMIT -> storage policy rows -> A2.
// The first failure abandons the rest of the text. The gate and the identity check come before the first DDL, so a refusal
// or a failed catalog read leaves the database exactly as it was. Package files are embedded byte-for-byte (LF) and must
// match the hashes below; the builder refuses any other source.
const root = new URL("../../lib/db/postgres/", import.meta.url);
export const a2InstallSources = Object.freeze([
  ["a2-install/0000_acl_gate.sql", null],
  ["0001_schema.sql", "3f88da7a33d9b63aafda5e12dbcad2a39de301ff4948c31d72582462a1b69b19"],
  ["0002_invariants.sql", "1b60efc9e79a0deeaea8e56bc84a05f647d2a7797de64d4f6defdb29a6cfa100"],
  ["0003_rls.sql", "7aa9567df35360112e6fa71554767e9980f0d7726f04600923cc41926cd9044d"],
  ["0004_storage_verification.sql", "61ceb11566a9d4a601a9c351cddf13be464b0bb75dcd8d669cef1ee70ae6089c"],
  ["managed-project-core/0001_install.sql", "c4e4bc131d2816e6107f0cff4033d8dc7b20825ccd56a6e40e8f6069f3546182"],
  ["managed-project-core/0003_topic_shorts.sql", "c1ea73be2b4c639dacbbb7373482783e57307376120abc23064023bb911656c0"],
  ["managed-project-plan/0001_install.sql", "33cc4d7714151eca427da7cb070ad55e26381727913d0a81fe8e7601b99cbef8"],
  ["managed-project-plan/0002_approval.sql", "80e8843af173d180dfd96c7d6f2a7b32d31cf56d36652235393b3f6a3dd65807"],
  ["managed-project-plan/0003_topic_shorts.sql", "6664e5eb6b3f499842ffa339bd33d70624eacffca6cf3ac90cc72f1655a6f086"],
  ["style-dna/0006_provider_originals.sql", "4f1ca2d2b26b07c7b89c0225b6dff755c07f4f62e43e493cdc86f4e0e2bf6237"],
  ["managed-scene-result/0001_install.sql", "8201ea90addca44cc16b9eba4d852ceaeaef2133e5bafbe89b0cbba478c8a441"],
  ["managed-scene-result/0002_transaction.sql", "93d300d809c759e81b8ac938085ddda47c85a8ab2e6faa09e5f5efac48e2095a"],
  ["managed-scene-result/0003_topic_shorts.sql", "cf6aaf2e63b9e08d5fec699d40233a7bc32fe6d5dcf35ae5ee7f166ee97e5eb1"],
  ["style-dna-scene/0001_install.sql", "d59e33286169ef4f10455a2e07d5cdb59c183476e37b1ce909608aabf9d7e9ef"],
] as const);

export type A2InstallTarget = Readonly<{ projectRef: string; database: string; installer: string;
  policy: Readonly<{ id: string; epoch: number; digest: string }> }>;
const ident = /^[a-z_][a-z0-9_]{0,62}$/;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export async function a2InstallBundle(input: A2InstallTarget) {
  const { projectRef, database, installer, policy } = input;
  if (!/^[a-z0-9]{20}$/.test(projectRef) || !ident.test(database) || !ident.test(installer) ||
    !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(policy.id) || !Number.isSafeInteger(policy.epoch) || policy.epoch < 1 ||
    !/^[a-f0-9]{64}$/.test(policy.digest)) throw new Error("A2 install bundle: invalid target");
  const files: { path: string; sha256: string; sql: string }[] = [];
  for (const [path, hash] of a2InstallSources) {
    const sql = (await readFile(new URL(path, root), "utf8")).replaceAll("\r\n", "\n");
    if (hash !== null && sha(sql) !== hash) throw new Error("A2 install bundle: source hash mismatch " + path);
    files.push({ path, sha256: sha(sql), sql: sql.endsWith("\n") ? sql : sql + "\n" });
  }
  const body = (path: string) => files.find(file => file.path === path)!.sql;
  const gucs = (group: string, withDatabase: boolean) => `SELECT set_config('dream.${group}.install_ref', '${projectRef}', false)` +
    (withDatabase ? `, set_config('dream.${group}.install_database', '${database}', false)` : "") + ";\n";
  const parts = [
    `-- A2 install bundle for ${projectRef} / ${database} as ${installer}. Run as ONE query in the installer's session.\n` +
    files.map(file => `--   ${file.sha256}  ${file.path}`).join("\n") + "\n",
    // Identity before anything else (same database, same installer session, PG17, not a superuser).
    `DO $a2_identity$ BEGIN\n  IF current_database() <> '${database}' OR current_user <> '${installer}'\n` +
    `    OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999\n` +
    `    OR (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN\n` +
    `    RAISE EXCEPTION 'A2_INSTALL_IDENTITY';\n  END IF;\nEND $a2_identity$;\n`,
    body("a2-install/0000_acl_gate.sql"),
    "-- Step 1: core\n", body("0001_schema.sql"), body("0002_invariants.sql"), body("0003_rls.sql"), body("0004_storage_verification.sql"),
    "-- Step 2: project core\n", gucs("project_core", false), body("managed-project-core/0001_install.sql"),
    body("managed-project-core/0003_topic_shorts.sql"),
    "-- Step 3: project plan\n", gucs("managed_plan", true), body("managed-project-plan/0001_install.sql"),
    body("managed-project-plan/0002_approval.sql"), body("managed-project-plan/0003_topic_shorts.sql"),
    "-- Step 5: A1 provider originals (Style DNA 0001-0005 already applied, step 4)\n", body("style-dna/0006_provider_originals.sql"),
    "-- Step 6: scene result\n", gucs("scene_result", true), body("managed-scene-result/0001_install.sql"),
    body("managed-scene-result/0002_transaction.sql"), body("managed-scene-result/0003_topic_shorts.sql"),
    "-- Step 7: storage policy rows (the private bucket itself is created through the Storage API)\n",
    `BEGIN;\nINSERT INTO dream.storage_policy_versions (policy_id, epoch, digest, created_at)\n` +
    `  VALUES ('${policy.id}', ${policy.epoch}, '${policy.digest}', clock_timestamp());\n` +
    `INSERT INTO dream.storage_policies (policy_id, epoch, digest, revision, updated_at)\n` +
    `  VALUES ('${policy.id}', ${policy.epoch}, '${policy.digest}', 0, clock_timestamp());\nCOMMIT;\n`,
    "-- Step 8: A2\n", gucs("style_dna_scene", true), body("style-dna-scene/0001_install.sql"),
  ];
  const sql = parts.join("\n");
  return Object.freeze({ sql, sha256: sha(sql), files: files.map(({ path, sha256 }) => ({ path, sha256 })) });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [projectRef, database, installer, policyId, epoch, digest, output] = process.argv.slice(2);
  if (process.argv.length !== 9 || !output) {
    throw new Error("Usage: a2-install-bundle.ts <project-ref> <database> <installer> <policy-id> <policy-epoch> <policy-digest> <output.sql>");
  }
  const bundle = await a2InstallBundle({ projectRef, database, installer, policy: { id: policyId, epoch: Number(epoch), digest } });
  await writeFile(output, bundle.sql, { encoding: "utf8", flag: "wx" });
  process.stdout.write(bundle.sha256 + "\n");
}
