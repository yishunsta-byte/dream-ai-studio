import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { supabasePublicConfig } from "../auth/config";
import { recordTiming, timedConnect } from "../observability/server-timing";
import { credentialGroup, credentialKey, credentialModels, credentialTestMap, credentialTestResult, geminiCredentialKey, modelId,
  type CredentialGroup, type CredentialModels, type CredentialTest, type GeminiProgram } from "./analysis-credential-contract";
import { isStyleDnaEngineModel, styleDnaEngine, type StyleDnaEngine, type StyleDnaEngineBasis, type StyleDnaEngineCredentialMetadata,
  type StyleDnaEngineCredentialWrite } from "./style-dna-engine-credential-contract";
import { styleDnaGenerationKeyFor, styleDnaGenerationProvider, type StyleDnaGenerationProvider } from "./style-dna-generation-credential-contract";
import { devkitCheckShape, devkitKit, devkitServiceKey, type DevkitCheck } from "../devkit/devkit-contract";
import type { DevkitKit } from "../devkit/backup-bundle";

type PoolLike = Pick<Pool, "connect">;
export type KeyRing = { primary: string; keys: Readonly<Record<string, Buffer>> };
type Metadata = { group: CredentialGroup; models: CredentialModels; version: number; updatedAt: string;
  lastTest: Partial<Record<GeminiProgram, CredentialTest>> };
type Opened = Metadata & { apiKey: string };
type YouTubeMetadata = Pick<Metadata, "version" | "updatedAt">;
export type YouTubeCredentialStore = {
  metadata(owner: string): Promise<YouTubeMetadata | undefined>;
  open(owner: string): Promise<(YouTubeMetadata & { apiKey: string }) | undefined>;
  write(owner: string, apiKey: string, expectedVersion: number): Promise<YouTubeMetadata | undefined>;
};
export type GeminiCredentialStore = {
  metadata(owner: string): Promise<Metadata[]>;
  open(owner: string, group: CredentialGroup): Promise<Opened | undefined>;
  write(owner: string, value: Pick<Opened, "group" | "models" | "apiKey">, expectedVersion: number): Promise<boolean>;
  recordTest(owner: string, group: CredentialGroup, version: number, program: GeminiProgram, code: CredentialTest["code"]): Promise<CredentialTest | undefined>;
};
type RegisteredEngine = Extract<StyleDnaEngineCredentialMetadata, { configured: true }>;
export type StyleDnaEngineCredentialStore = {
  metadata(owner: string): Promise<Partial<Record<StyleDnaEngine, RegisteredEngine>>>;
  open(owner: string, provider: StyleDnaEngine): Promise<(RegisteredEngine & { apiKey: string }) | undefined>;
  isCurrent(owner: string, engine: StyleDnaEngineBasis): Promise<boolean>;
  whileCurrent<T>(owner: string, engine: StyleDnaEngineBasis, run: () => Promise<T>): Promise<T | undefined>;
  write(owner: string, input: StyleDnaEngineCredentialWrite): Promise<RegisteredEngine | "stale" | "invalid_input">;
};

type RegisteredGeneration = { version: number; updatedAt: string };
// 생성 공급자 키: 분석 엔진 키와 다른 표·버전·AAD. 목록(metadata)은 복호화하지 않는다.
export type StyleDnaGenerationCredentialStore = {
  metadata(owner: string): Promise<Partial<Record<StyleDnaGenerationProvider, RegisteredGeneration>>>;
  open(owner: string, provider: StyleDnaGenerationProvider): Promise<(RegisteredGeneration & { apiKey: string }) | undefined>;
  whileCurrent<T>(owner: string, provider: StyleDnaGenerationProvider, version: number, run: () => Promise<T>): Promise<T | undefined>;
  write(owner: string, provider: StyleDnaGenerationProvider, apiKey: string, expectedVersion: number): Promise<RegisteredGeneration | "stale">;
};

// DEVKIT-ADMIN-1210: 배포키트 사이트(키트 Supabase 관리자 키 포함). 키는 다른 저장소와 같은 키 고리·AES-256-GCM으로
// 봉인하고 AAD는 owner+kit+version+key_id. 목록은 복호화하지 않는다. 키트 HTTP 동안에는 이 저장소의 연결을 잡지 않도록
// open(짧은 거래)→HTTP→recordCheck/recordBackup(짧은 거래)로 나눠 쓴다.
export type DevkitSiteMeta = {
  version: number; siteUrl: string; supabaseUrl: string | null; keySaved: boolean;
  lastCheck: DevkitCheck | null; lastBackupAt: string | null; updatedAt: string;
};
export type DevkitBackupMeta = { id: string; createdAt: string; kitVersion: string; sha256: string; sizeBytes: number;
  tableCounts: Record<string, number>; storagePath: string };
export type DevkitSiteStore = {
  list(owner: string): Promise<Partial<Record<DevkitKit, DevkitSiteMeta>>>;
  backups(owner: string, kit: DevkitKit, limit: number): Promise<DevkitBackupMeta[]>;
  /** 키트 한 개의 사이트와 최근 백업 기록을 거래 하나(연결 한 번)로 읽는다. */
  detail(owner: string, kit: DevkitKit, limit: number): Promise<{ site: DevkitSiteMeta | undefined; backups: DevkitBackupMeta[] }>;
  findBackup(owner: string, kit: DevkitKit, sha256: string): Promise<DevkitBackupMeta | undefined>;
  open(owner: string, kit: DevkitKit): Promise<(DevkitSiteMeta & { serviceKey: string | null }) | undefined>;
  write(owner: string, kit: DevkitKit, input: { siteUrl: string; supabaseUrl: string | null; serviceKey?: string | null },
    expectedVersion: number): Promise<DevkitSiteMeta | "stale" | "invalid_input" | "key_needs_reentry">;
  recordCheck(owner: string, kit: DevkitKit, version: number, check: DevkitCheck): Promise<boolean>;
  recordBackup(owner: string, kit: DevkitKit, version: number,
    backup: Omit<DevkitBackupMeta, "createdAt">): Promise<boolean>;
  /** 백업·복원 임대(0009). 계정·키트마다 살아 있는 임대는 하나뿐이며, 시간은 DB 시계로만 잰다. */
  acquireLease(owner: string, kit: DevkitKit, op: DevkitLeaseOp, token: string, ttlSeconds: number): Promise<DevkitLeaseResult>;
  /** 내 토큰의 임대가 아직 살아 있을 때만 늘린다. 이미 잃었으면 false. */
  renewLease(owner: string, kit: DevkitKit, token: string, ttlSeconds: number): Promise<boolean>;
  /** 내 토큰의 임대를 지금 만료시킨다(행은 남는다. DELETE 권한은 없다). */
  releaseLease(owner: string, kit: DevkitKit, token: string): Promise<void>;
};
export type DevkitLeaseOp = "backup" | "restore";
export type DevkitLeaseResult = "acquired" | "not_registered" | { busy: { op: DevkitLeaseOp | null; retryAfter: number } };

const role = "dream_gemini_app";
const table = "dream_gemini_credentials.credentials";
const youtubeTable = "dream_gemini_credentials.youtube_credentials";
const engineTable = "dream_gemini_credentials.style_dna_engine_credentials";
const generationTable = "dream_gemini_credentials.style_dna_generation_credentials";
const devkitSitesTable = "dream_gemini_credentials.devkit_sites";
const devkitBackupsTable = "dream_gemini_credentials.devkit_backups";
const devkitLeasesTable = "dream_gemini_credentials.devkit_leases";
const devkitColumns = "kit,version,site_url,supabase_url,key_id,last_check,last_backup_at,updated_at";
const devkitBackupColumns = "id,kit_version,table_counts,sha256,size_bytes,storage_path,created_at";
const DEVKIT_KEY_CIPHERTEXT_MAX = 2048;
const unavailable = () => new Error("Analysis credential store unavailable");
const metadataColumns = "provider_group,models,version,updated_at,key_id,last_test";
const keyName = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const encryptedKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const configShape = z.strictObject({ primary: keyName, keys: z.record(keyName, encryptedKey) });
const keyRow = z.object({
  version: z.number().int().min(1).max(2_147_483_647), updated_at: z.date(), key_id: keyName,
});
const rowShape = keyRow.extend({ provider_group: z.enum(["reference", "music"]), models: z.unknown(),
  last_test: credentialTestMap });
type Row = z.infer<typeof rowShape>;
const engineColumns = "provider,model_id,version,updated_at,key_id";
const engineRow = keyRow.extend({ provider: styleDnaEngine, model_id: modelId })
  .refine(row => isStyleDnaEngineModel(row.provider, row.model_id));
const generationColumns = "provider,version,updated_at,key_id";
const generationRow = keyRow.extend({ provider: styleDnaGenerationProvider });
const devkitRow = z.object({
  kit: devkitKit, version: z.number().int().min(1).max(2_147_483_647), site_url: z.string(), supabase_url: z.string().nullable(),
  key_id: keyName.nullable(), last_check: z.unknown(), last_backup_at: z.date().nullable(), updated_at: z.date(),
});
const devkitBackupRow = z.object({
  id: z.guid(), kit_version: z.string(), table_counts: z.record(z.string(), z.number().int().min(0)), sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size_bytes: z.union([z.string().regex(/^\d{1,15}$/), z.number().int()]), storage_path: z.string(), created_at: z.date(),
});

export function readGeminiCredentialKeyRing(value: string): KeyRing {
  if (value.length > 4096) throw unavailable();
  const { primary, keys } = configShape.parse(JSON.parse(value));
  if (!Object.hasOwn(keys, primary) || Object.keys(keys).length > 4) throw unavailable();
  return { primary, keys: Object.fromEntries(Object.entries(keys).map(([id, encoded]) => {
    const bytes = Buffer.from(encoded, "base64url");
    if (bytes.length !== 32 || bytes.toString("base64url") !== encoded) throw unavailable();
    return [id, bytes];
  })) };
}

export function keyFor(ring: KeyRing, id: string) {
  if (!Object.hasOwn(ring.keys, id)) throw unavailable();
  return ring.keys[id];
}

function metadata(row: Row, ring: KeyRing): Metadata {
  keyFor(ring, row.key_id);
  return { group: row.provider_group, models: credentialModels(row.provider_group, row.models),
    version: row.version, updatedAt: row.updated_at.toISOString(), lastTest: row.last_test };
}

const aad = (owner: string, group: CredentialGroup, version: number, models: CredentialModels, keyId: string) =>
  Buffer.from(JSON.stringify(["dream-gemini-credential-v1", owner, group, version, models, keyId]));

const youtubeAad = (owner: string, version: number, keyId: string) =>
  Buffer.from(JSON.stringify(["dream-youtube-credential-v1", owner.toLowerCase(), version, keyId]));

const engineAad = (owner: string, provider: StyleDnaEngine, version: number, model: string, keyId: string) =>
  Buffer.from(JSON.stringify(["dream-style-dna-engine-credential-v1", owner.toLowerCase(), provider, version, model, keyId]));

const devkitAad = (owner: string, kit: DevkitKit, version: number, keyId: string) =>
  Buffer.from(JSON.stringify(["dream-devkit-site-credential-v1", owner.toLowerCase(), kit, version, keyId]));

function devkitMeta(row: z.infer<typeof devkitRow>, ring: KeyRing): DevkitSiteMeta {
  if (row.key_id !== null) keyFor(ring, row.key_id);
  const check = devkitCheckShape.safeParse(row.last_check);
  return { version: row.version, siteUrl: row.site_url, supabaseUrl: row.supabase_url, keySaved: row.key_id !== null,
    lastCheck: check.success ? check.data : null, lastBackupAt: row.last_backup_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString() };
}

function devkitBackupMeta(raw: unknown): DevkitBackupMeta {
  const row = devkitBackupRow.parse(raw);
  return { id: row.id, createdAt: row.created_at.toISOString(), kitVersion: row.kit_version, sha256: row.sha256,
    sizeBytes: Number(row.size_bytes), tableCounts: row.table_counts, storagePath: row.storage_path };
}

function openDevkitKey(owner: string, raw: Record<string, unknown>, row: z.infer<typeof devkitRow>, ring: KeyRing) {
  if (row.key_id === null) return null;
  return openKey(raw, keyFor(ring, row.key_id), devkitAad(owner, row.kit, row.version, row.key_id), devkitServiceKey,
    DEVKIT_KEY_CIPHERTEXT_MAX);
}

const generationAad = (owner: string, provider: StyleDnaGenerationProvider, version: number, keyId: string) =>
  Buffer.from(JSON.stringify(["dream-style-dna-generation-credential-v1", owner.toLowerCase(), provider, version, keyId]));

// 키 봉인·열기는 같은 키 고리·AES-256-GCM 규칙을 다른 저장소(배포키트 devkit_sites, analysis-credentials 0008)도 쓰도록 내보낸다.
// 키 형식 검사(keyFormat)는 늘 부르는 쪽이 정한다.
export function sealKey(apiKey: string, ring: KeyRing, associatedData: Buffer, keyFormat = credentialKey) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(ring, ring.primary), nonce);
  cipher.setAAD(associatedData);
  const ciphertext = Buffer.concat([cipher.update(keyFormat.parse(apiKey), "utf8"), cipher.final()]);
  return [ring.primary, nonce, ciphertext, cipher.getAuthTag()] as const;
}

// maxCiphertext: 암호문 바이트 상한(기본 256, 공급자 API 키). 더 긴 키(배포키트 Supabase 관리자 키, 2048)는 부르는 쪽이 넘긴다.
export function openKey({ nonce, ciphertext, tag }: Record<string, unknown>, key: Buffer, associatedData: Buffer, keyFormat = credentialKey,
  maxCiphertext = 256) {
  if (!Buffer.isBuffer(nonce) || nonce.length !== 12 || !Buffer.isBuffer(ciphertext) || ciphertext.length > maxCiphertext ||
      !Buffer.isBuffer(tag) || tag.length !== 16) throw unavailable();
  const cipher = createDecipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(associatedData);
  cipher.setAuthTag(tag);
  const bytes = Buffer.concat([cipher.update(ciphertext), cipher.final()]);
  try { return keyFormat.parse(bytes.toString("utf8")); }
  finally { bytes.fill(0); }
}

function keyVersionMetadata(row: z.infer<typeof keyRow>, ring: KeyRing): YouTubeMetadata {
  keyFor(ring, row.key_id);
  return { version: row.version, updatedAt: row.updated_at.toISOString() };
}

function engineMetadata(row: z.infer<typeof engineRow>, ring: KeyRing): RegisteredEngine {
  return { ...keyVersionMetadata(row, ring), configured: true, modelId: row.model_id };
}

function openEngineKey(owner: string, raw: Record<string, unknown>, row: z.infer<typeof engineRow>, ring: KeyRing) {
  return openKey(raw, keyFor(ring, row.key_id), engineAad(owner, row.provider, row.version, row.model_id, row.key_id));
}

async function currentEngine(client: PoolClient, owner: string, engine: StyleDnaEngineBasis, lock = false) {
  const result = await client.query(`SELECT 1 FROM ${engineTable} WHERE owner_id=$1 AND provider=$2 AND model_id=$3 AND version=$4${lock ? " FOR SHARE" : ""}`,
    [owner, engine.provider, engine.modelId, engine.credentialVersion]);
  return result.rowCount === 1;
}

export function createAnalysisCredentialStores(pool: PoolLike, ring: KeyRing) {
  async function transaction<T>(owner: string, readOnly: boolean, run: (client: PoolClient) => Promise<T>) {
    let client: PoolClient | undefined;
    let broken = false;
    // 빌린 연결이 거래 중(예: whileCurrent가 결과 저장을 기다리는 동안) 끊기면 pg가 연결 객체에 error 이벤트를 낸다.
    // 듣는 곳이 없으면 프로세스 예외가 되므로 받아서 그 연결을 버리고, 거래는 아래 catch에서 저장소 오류로 끝난다.
    const dropped = () => { broken = true; };
    const startedAt = performance.now();
    try {
      const id = z.guid().parse(owner).toLowerCase();
      client = await timedConnect<PoolClient>("cred-conn", pool);
      client.on("error", dropped);
      await client.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
      await client.query("SET LOCAL search_path = pg_catalog; SET LOCAL statement_timeout = '3s'; SET LOCAL lock_timeout = '2s'");
      const identity = await client.query(`SELECT current_user = session_user AND current_user = $1
        AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolinherit)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid) AS allowed
        FROM pg_roles r WHERE r.rolname = current_user`, [role]);
      if (identity.rows[0]?.allowed !== true) throw unavailable();
      await client.query("SELECT set_config('dream_gemini.owner_id',$1,true)", [id]);
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch {
      if (client) {
        try { await client.query("ROLLBACK"); }
        catch { broken = true; }
      }
      throw unavailable();
    } finally {
      client?.removeListener("error", dropped);
      client?.release(broken);
      recordTiming("cred-tx", startedAt, readOnly ? "read" : "write");
    }
  }

  // BACKEND-STYLE-DNA-LIST-QUEUE-1210: Style DNA 목록은 같은 계정의 Gemini·분석 엔진·생성 키 목록을 동시에 찾는다.
  // 풀이 2개라 거래 셋이면 하나가 줄을 섰다. 연결을 기다리는 동안 들어온 같은 계정의 목록 읽기는 그 거래에 합류해
  // 거래 하나(연결·역할 검사 한 번)에서 표마다 SELECT 하나씩 읽는다. 합류는 본 질의 시작 전까지만 받으므로 늘 그 뒤 값을 본다.
  // 묶은 거래가 실패하면 합류한 읽기를 따로 다시 읽어, 하나의 실패가 다른 읽기로 번지지 않게 한다(기존 동작 유지).
  const settingsReads = {
    gemini: { sql: `SELECT ${metadataColumns} FROM ${table} WHERE owner_id=$1`,
      parse: (rows: unknown[]) => rows.map(row => metadata(rowShape.parse(row), ring)) },
    engines: { sql: `SELECT ${engineColumns} FROM ${engineTable} WHERE owner_id=$1`,
      parse: (rows: unknown[]) => Object.fromEntries(rows.map(raw => {
        const row = engineRow.parse(raw);
        return [row.provider, engineMetadata(row, ring)];
      })) as Partial<Record<StyleDnaEngine, RegisteredEngine>> },
    generators: { sql: `SELECT ${generationColumns} FROM ${generationTable} WHERE owner_id=$1`,
      parse: (rows: unknown[]) => Object.fromEntries(rows.map(raw => {
        const row = generationRow.parse(raw);
        return [row.provider, keyVersionMetadata(row, ring)];
      })) as Partial<Record<StyleDnaGenerationProvider, RegisteredGeneration>> },
    devkit: { sql: `SELECT ${devkitColumns} FROM ${devkitSitesTable} WHERE owner_id=$1`,
      parse: (rows: unknown[]) => Object.fromEntries(rows.map(raw => {
        const row = devkitRow.parse(raw);
        return [row.kit, devkitMeta(row, ring)];
      })) as Partial<Record<DevkitKit, DevkitSiteMeta>> },
  };
  type SettingsKind = keyof typeof settingsReads;
  type SettingsValue<K extends SettingsKind> = ReturnType<(typeof settingsReads)[K]["parse"]>;
  type Waiter = { resolve(value: unknown): void; reject(error: unknown): void };
  const joinable = new Map<string, Map<SettingsKind, Waiter[]>>();

  const readOne = <K extends SettingsKind>(owner: string, kind: K) => transaction(owner, true, async client => {
    const { rows } = await client.query(settingsReads[kind].sql, [owner]);
    return settingsReads[kind].parse(rows) as SettingsValue<K>;
  });

  async function runSettingsBatch(owner: string, wants: Map<SettingsKind, Waiter[]>) {
    const settle = (kind: SettingsKind, value: Promise<unknown>) =>
      value.then(result => wants.get(kind)!.forEach(item => item.resolve(result)), error => wants.get(kind)!.forEach(item => item.reject(error)));
    let rows: Map<SettingsKind, unknown[]>;
    try {
      rows = await transaction(owner, true, async client => {
        if (joinable.get(owner) === wants) joinable.delete(owner);
        const read = new Map<SettingsKind, unknown[]>();
        for (const kind of wants.keys()) read.set(kind, (await client.query(settingsReads[kind].sql, [owner])).rows);
        return read;
      });
    } catch (error) {
      if (joinable.get(owner) === wants) joinable.delete(owner);
      if (wants.size === 1) { for (const kind of wants.keys()) await settle(kind, Promise.reject(error)); return; }
      await Promise.all([...wants.keys()].map(kind => settle(kind, readOne(owner, kind))));
      return;
    }
    // 행 검사는 표마다 따로 한다: 한 표의 이상 행은 그 읽기만 저장소 오류로 끝낸다(기존과 같은 오류).
    for (const [kind, found] of rows) {
      let parsed: Promise<unknown>;
      try { parsed = Promise.resolve(settingsReads[kind].parse(found)); }
      catch { parsed = Promise.reject(unavailable()); }
      await settle(kind, parsed);
    }
  }

  function readSettings<K extends SettingsKind>(owner: string, kind: K): Promise<SettingsValue<K>> {
    return new Promise<SettingsValue<K>>((resolve, reject) => {
      let wants = joinable.get(owner);
      const fresh = !wants;
      if (!wants) { wants = new Map(); joinable.set(owner, wants); }
      const list = wants.get(kind) ?? [];
      list.push({ resolve: resolve as (value: unknown) => void, reject });
      wants.set(kind, list);
      if (fresh) void runSettingsBatch(owner, wants);
    });
  }

  const gemini: GeminiCredentialStore = {
    metadata: owner => readSettings(owner, "gemini"),
    open: (owner, group) => transaction(owner, true, async client => {
      const { rows } = await client.query(`SELECT ${metadataColumns},nonce,ciphertext,tag FROM ${table}
        WHERE owner_id=$1 AND provider_group=$2`, [owner, group]);
      if (!rows[0]) return undefined;
      const row = rowShape.parse(rows[0]);
      const saved = metadata(row, ring);
      return { ...saved, apiKey: openKey(rows[0], keyFor(ring, row.key_id),
        aad(owner.toLowerCase(), group, row.version, saved.models, row.key_id), geminiCredentialKey) };
    }),
    write: (owner, { group, models, apiKey }, expectedVersion) => transaction(owner, false, async client => {
      const parsedModels = credentialModels(group, models);
      const version = expectedVersion + 1;
      const sealed = sealKey(apiKey, ring, aad(owner.toLowerCase(), group, version, parsedModels, ring.primary), geminiCredentialKey);
      const args = [owner, group, version, JSON.stringify(parsedModels), ...sealed];
      const result = expectedVersion === 0
        ? await client.query(`INSERT INTO ${table}(owner_id,provider_group,version,models,key_id,nonce,ciphertext,tag)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (owner_id,provider_group) DO NOTHING`, args)
        : await client.query(`UPDATE ${table} SET version=$3,models=$4,key_id=$5,nonce=$6,ciphertext=$7,tag=$8,
            last_test='{}'::jsonb,updated_at=clock_timestamp() WHERE owner_id=$1 AND provider_group=$2 AND version=$9`, [...args, expectedVersion]);
      return result.rowCount === 1;
    }),
    recordTest: (owner, group, version, program, code) => transaction(owner, false, async client => {
      if (credentialGroup(program) !== group) throw unavailable();
      const { rows } = await client.query(`UPDATE ${table}
        SET last_test=last_test || jsonb_build_object($4::text,jsonb_build_object(
          'version',version,'status',$5::text,'code',$6::text,
          'checkedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
        WHERE owner_id=$1 AND provider_group=$2 AND version=$3 RETURNING last_test->($4::text) AS result`,
      [owner, group, version, program, code ? "failed" : "verified", code]);
      return rows[0] ? credentialTestResult.parse(rows[0].result) : undefined;
    }),
  };
  const youtube: YouTubeCredentialStore = {
    metadata: owner => transaction(owner, true, async client => {
      const { rows } = await client.query(`SELECT version,updated_at,key_id FROM ${youtubeTable} WHERE owner_id=$1`, [owner]);
      return rows[0] && keyVersionMetadata(keyRow.parse(rows[0]), ring);
    }),
    open: owner => transaction(owner, true, async client => {
      const { rows } = await client.query(`SELECT version,updated_at,key_id,nonce,ciphertext,tag FROM ${youtubeTable} WHERE owner_id=$1`, [owner]);
      if (!rows[0]) return undefined;
      const row = keyRow.parse(rows[0]);
      return { ...keyVersionMetadata(row, ring),
        apiKey: openKey(rows[0], keyFor(ring, row.key_id), youtubeAad(owner, row.version, row.key_id)) };
    }),
    write: (owner, apiKey, expectedVersion) => transaction(owner, false, async client => {
      const version = expectedVersion + 1;
      const args = [owner, version, ...sealKey(apiKey, ring, youtubeAad(owner, version, ring.primary))];
      const result = expectedVersion === 0
        ? await client.query(`INSERT INTO ${youtubeTable}(owner_id,version,key_id,nonce,ciphertext,tag)
            VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (owner_id) DO NOTHING RETURNING version,updated_at,key_id`, args)
        : await client.query(`UPDATE ${youtubeTable} SET version=$2,key_id=$3,nonce=$4,ciphertext=$5,tag=$6,updated_at=clock_timestamp()
            WHERE owner_id=$1 AND version=$7 RETURNING version,updated_at,key_id`, [...args, expectedVersion]);
      return result.rows[0] && keyVersionMetadata(keyRow.parse(result.rows[0]), ring);
    }),
  };
  const engines: StyleDnaEngineCredentialStore = {
    metadata: owner => readSettings(owner, "engines"),
    open: (owner, provider) => transaction(owner, true, async client => {
      const { rows: [raw] } = await client.query(`SELECT ${engineColumns},nonce,ciphertext,tag FROM ${engineTable}
        WHERE owner_id=$1 AND provider=$2`, [owner, provider]);
      if (!raw) return;
      const row = engineRow.parse(raw);
      return { ...engineMetadata(row, ring), apiKey: openEngineKey(owner, raw, row, ring) };
    }),
    isCurrent: (owner, engine) => transaction(owner, true, client => currentEngine(client, owner, engine)),
    // Hold the key/settings row until the Style DNA result transaction commits.
    whileCurrent: (owner, engine, run) => transaction(owner, false, async client => {
      if (await currentEngine(client, owner, engine, true)) return run();
    }),
    write: (owner, { provider, modelId, apiKey, expectedVersion }) => transaction(owner, false, async client => {
      let key = apiKey;
      if (key === undefined) {
        const { rows: [raw] } = await client.query(`SELECT ${engineColumns},nonce,ciphertext,tag FROM ${engineTable}
          WHERE owner_id=$1 AND provider=$2 AND version=$3`, [owner, provider, expectedVersion]);
        if (!raw) return "stale";
        const current = engineRow.parse(raw);
        key = openEngineKey(owner, raw, current, ring);
      }
      if (modelId.includes(key)) return "invalid_input";
      const version = expectedVersion + 1;
      const args = [owner, provider, modelId, version, ...sealKey(key, ring, engineAad(owner, provider, version, modelId, ring.primary))];
      const result = expectedVersion === 0
        ? await client.query(`INSERT INTO ${engineTable}(owner_id,provider,model_id,version,key_id,nonce,ciphertext,tag)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (owner_id,provider) DO NOTHING RETURNING ${engineColumns}`, args)
        : await client.query(`UPDATE ${engineTable} SET model_id=$3,version=$4,key_id=$5,nonce=$6,ciphertext=$7,tag=$8,
            updated_at=clock_timestamp() WHERE owner_id=$1 AND provider=$2 AND version=$9 RETURNING ${engineColumns}`, [...args, expectedVersion]);
      return result.rows[0] ? engineMetadata(engineRow.parse(result.rows[0]), ring) : "stale";
    }),
  };
  const generators: StyleDnaGenerationCredentialStore = {
    metadata: owner => readSettings(owner, "generators"),
    open: (owner, provider) => transaction(owner, true, async client => {
      const { rows: [raw] } = await client.query(`SELECT ${generationColumns},nonce,ciphertext,tag FROM ${generationTable}
        WHERE owner_id=$1 AND provider=$2`, [owner, provider]);
      if (!raw) return;
      const row = generationRow.parse(raw);
      return { ...keyVersionMetadata(row, ring),
        apiKey: openKey(raw, keyFor(ring, row.key_id), generationAad(owner, row.provider, row.version, row.key_id), styleDnaGenerationKeyFor(row.provider)) };
    }),
    // 결과 저장 거래가 커밋될 때까지 키 행을 잡아 두어, 그 사이 회전(버전 증가)이 끼어들지 못하게 한다.
    whileCurrent: (owner, provider, version, run) => transaction(owner, false, async client => {
      const held = await client.query(`SELECT 1 FROM ${generationTable} WHERE owner_id=$1 AND provider=$2 AND version=$3 FOR SHARE`,
        [owner, provider, version]);
      if (held.rowCount === 1) return run();
    }),
    write: (owner, provider, apiKey, expectedVersion) => transaction(owner, false, async client => {
      const version = expectedVersion + 1;
      const args = [owner, provider, version,
        ...sealKey(apiKey, ring, generationAad(owner, provider, version, ring.primary), styleDnaGenerationKeyFor(provider))];
      const result = expectedVersion === 0
        ? await client.query(`INSERT INTO ${generationTable}(owner_id,provider,version,key_id,nonce,ciphertext,tag)
            VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (owner_id,provider) DO NOTHING RETURNING ${generationColumns}`, args)
        : await client.query(`UPDATE ${generationTable} SET version=$3,key_id=$4,nonce=$5,ciphertext=$6,tag=$7,
            updated_at=clock_timestamp() WHERE owner_id=$1 AND provider=$2 AND version=$8 RETURNING ${generationColumns}`, [...args, expectedVersion]);
      return result.rows[0] ? keyVersionMetadata(generationRow.parse(result.rows[0]), ring) : "stale";
    }),
  };
  const devkit: DevkitSiteStore = {
    list: owner => readSettings(owner, "devkit"),
    backups: (owner, kit, limit) => transaction(owner, true, async client => {
      const { rows } = await client.query(`SELECT ${devkitBackupColumns} FROM ${devkitBackupsTable}
        WHERE owner_id=$1 AND kit=$2 ORDER BY created_at DESC LIMIT $3`, [owner, kit, Math.max(1, Math.min(50, limit))]);
      return rows.map(devkitBackupMeta);
    }),
    detail: (owner, kit, limit) => transaction(owner, true, async client => {
      const { rows: [raw] } = await client.query(`SELECT ${devkitColumns} FROM ${devkitSitesTable} WHERE owner_id=$1 AND kit=$2`, [owner, kit]);
      const { rows } = await client.query(`SELECT ${devkitBackupColumns} FROM ${devkitBackupsTable}
        WHERE owner_id=$1 AND kit=$2 ORDER BY created_at DESC LIMIT $3`, [owner, kit, Math.max(1, Math.min(50, limit))]);
      return { site: raw ? devkitMeta(devkitRow.parse(raw), ring) : undefined, backups: rows.map(devkitBackupMeta) };
    }),
    findBackup: (owner, kit, sha256) => transaction(owner, true, async client => {
      const { rows: [raw] } = await client.query(`SELECT ${devkitBackupColumns} FROM ${devkitBackupsTable}
        WHERE owner_id=$1 AND kit=$2 AND sha256=$3 ORDER BY created_at DESC LIMIT 1`, [owner, kit, sha256]);
      return raw ? devkitBackupMeta(raw) : undefined;
    }),
    open: (owner, kit) => transaction(owner, true, async client => {
      const { rows: [raw] } = await client.query(`SELECT ${devkitColumns},nonce,ciphertext,tag FROM ${devkitSitesTable}
        WHERE owner_id=$1 AND kit=$2`, [owner, kit]);
      if (!raw) return;
      const row = devkitRow.parse(raw);
      return { ...devkitMeta(row, ring), serviceKey: openDevkitKey(owner, raw, row, ring) };
    }),
    write: (owner, kit, { siteUrl, supabaseUrl, serviceKey }, expectedVersion) => transaction(owner, false, async client => {
      let key = serviceKey;
      if (key === undefined) {
        if (expectedVersion === 0) key = null;
        else {
          const { rows: [raw] } = await client.query(`SELECT ${devkitColumns},nonce,ciphertext,tag FROM ${devkitSitesTable}
            WHERE owner_id=$1 AND kit=$2 AND version=$3`, [owner, kit, expectedVersion]);
          if (!raw) return "stale";
          const row = devkitRow.parse(raw);
          // 저장된 키는 등록한 Supabase 주소의 키다. 주소만 바꾸면 그 키를 새 주소용으로 옮기지 않고 다시 넣게 한다.
          if (row.key_id !== null && supabaseUrl !== null && row.supabase_url !== supabaseUrl) return "key_needs_reentry";
          key = openDevkitKey(owner, raw, row, ring);
        }
      }
      if (key !== null && supabaseUrl === null) return "invalid_input";
      const version = expectedVersion + 1;
      const sealed = key === null ? [null, null, null, null]
        : sealKey(key, ring, devkitAad(owner, kit, version, ring.primary), devkitServiceKey);
      const args = [owner, kit, version, siteUrl, supabaseUrl, ...sealed];
      const result = expectedVersion === 0
        ? await client.query(`INSERT INTO ${devkitSitesTable}(owner_id,kit,version,site_url,supabase_url,key_id,nonce,ciphertext,tag)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (owner_id,kit) DO NOTHING RETURNING ${devkitColumns}`, args)
        : await client.query(`UPDATE ${devkitSitesTable} SET version=$3,site_url=$4,supabase_url=$5,key_id=$6,nonce=$7,ciphertext=$8,tag=$9,
            last_check='{}'::jsonb,updated_at=clock_timestamp() WHERE owner_id=$1 AND kit=$2 AND version=$10 RETURNING ${devkitColumns}`,
          [...args, expectedVersion]);
      return result.rows[0] ? devkitMeta(devkitRow.parse(result.rows[0]), ring) : "stale";
    }),
    recordCheck: (owner, kit, version, check) => transaction(owner, false, async client => {
      const parsed = devkitCheckShape.parse(check);
      const result = await client.query(`UPDATE ${devkitSitesTable} SET last_check=$4::jsonb
        WHERE owner_id=$1 AND kit=$2 AND version=$3`, [owner, kit, version, JSON.stringify(parsed)]);
      return result.rowCount === 1;
    }),
    recordBackup: (owner, kit, version, backup) => transaction(owner, false, async client => {
      const touched = await client.query(`UPDATE ${devkitSitesTable} SET last_backup_at=clock_timestamp()
        WHERE owner_id=$1 AND kit=$2 AND version=$3`, [owner, kit, version]);
      if (touched.rowCount !== 1) return false;
      await client.query(`INSERT INTO ${devkitBackupsTable}(id,owner_id,kit,kit_version,table_counts,sha256,size_bytes,storage_path)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)`, [backup.id, owner, kit, backup.kitVersion, JSON.stringify(backup.tableCounts),
        backup.sha256, backup.sizeBytes, backup.storagePath]);
      return true;
    }),
    // 획득은 한 문장: 행이 없으면 넣고, 있으면 만료된 경우에만 덮는다. 동시에 들어와도 유일 키가 하나만 통과시킨다.
    // 사이트 행이 없으면 넣지 않는다(외래 키 오류로 거래를 깨지 않도록).
    acquireLease: (owner, kit, op, token, ttlSeconds) => transaction(owner, false, async client => {
      const taken = await client.query(`INSERT INTO ${devkitLeasesTable}(owner_id,kit,token,op,expires_at)
        SELECT $1,$2,$3,$4,clock_timestamp()+make_interval(secs=>$5) WHERE EXISTS
          (SELECT 1 FROM ${devkitSitesTable} WHERE owner_id=$1 AND kit=$2)
        ON CONFLICT (owner_id,kit) DO UPDATE SET token=EXCLUDED.token,op=EXCLUDED.op,expires_at=EXCLUDED.expires_at
        WHERE ${devkitLeasesTable}.expires_at <= clock_timestamp() RETURNING token`, [owner, kit, token, op, ttlSeconds]);
      if (taken.rowCount === 1) return "acquired" as const;
      const { rows: [held] } = await client.query(`SELECT op,
          greatest(1, ceil(extract(epoch FROM expires_at - clock_timestamp())))::int AS retry_after
        FROM ${devkitLeasesTable} WHERE owner_id=$1 AND kit=$2`, [owner, kit]);
      if (!held) {
        const site = await client.query(`SELECT 1 FROM ${devkitSitesTable} WHERE owner_id=$1 AND kit=$2`, [owner, kit]);
        if (site.rowCount === 0) return "not_registered" as const;
      }
      const leaseOp: DevkitLeaseOp | null = held?.op === "backup" || held?.op === "restore" ? held.op : null;
      return { busy: { op: leaseOp, retryAfter: typeof held?.retry_after === "number" ? held.retry_after : 1 } };
    }),
    renewLease: (owner, kit, token, ttlSeconds) => transaction(owner, false, async client => {
      const result = await client.query(`UPDATE ${devkitLeasesTable} SET expires_at=clock_timestamp()+make_interval(secs=>$4)
        WHERE owner_id=$1 AND kit=$2 AND token=$3 AND expires_at > clock_timestamp()`, [owner, kit, token, ttlSeconds]);
      return result.rowCount === 1;
    }),
    releaseLease: (owner, kit, token) => transaction(owner, false, async client => {
      await client.query(`UPDATE ${devkitLeasesTable} SET expires_at=clock_timestamp()
        WHERE owner_id=$1 AND kit=$2 AND token=$3 AND expires_at > clock_timestamp()`, [owner, kit, token]);
    }),
  };
  return { gemini, youtube, engines, generators, devkit };
}

export function createGeminiCredentialStore(pool: PoolLike, ring: KeyRing): GeminiCredentialStore {
  return createAnalysisCredentialStores(pool, ring).gemini;
}

let runtimeStore: ReturnType<typeof createAnalysisCredentialStores> | undefined;
function openRuntimeAnalysisCredentialStores() {
  if (runtimeStore) return runtimeStore;
  const env = process.env;
  const raw = env.DREAM_ANALYSIS_CREDENTIALS_DB_URL;
  const keys = env.DREAM_ANALYSIS_CREDENTIALS_KEYS;
  if (raw === undefined && keys === undefined) return null;
  try {
    const project = supabasePublicConfig(env)?.url;
    const ref = project?.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co$/)?.[1];
    if (!raw || !keys || !ref) throw unavailable();
    const url = new URL(raw);
    const user = decodeURIComponent(url.username), password = decodeURIComponent(url.password);
    const hostname = url.hostname;
    const direct = hostname === `db.${ref}.supabase.co` && url.port === "5432" && user === role;
    const pooled = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(hostname) &&
      ["5432", "6543"].includes(url.port) && user === `${role}.${ref}`;
    if (!["postgres:", "postgresql:"].includes(url.protocol) || (!direct && !pooled) ||
        url.pathname !== "/postgres" || !password || url.search || url.hash) throw unavailable();
    const ring = readGeminiCredentialKeyRing(keys);
    const ca = env.DREAM_ANALYSIS_CREDENTIALS_DB_CA?.trim();
    const pool = new Pool({ host: hostname, port: Number(url.port), database: "postgres", user, password,
      ssl: { rejectUnauthorized: true, servername: hostname, ...(ca && { ca }) },
      max: 2, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 4_000, allowExitOnIdle: true });
    pool.on("error", () => { /* Drop idle connections without exposing server or credential details. */ });
    runtimeStore = createAnalysisCredentialStores(pool, ring);
    return runtimeStore;
  } catch { throw unavailable(); }
}

export function openRuntimeGeminiCredentialStore(): GeminiCredentialStore | null {
  return openRuntimeAnalysisCredentialStores()?.gemini ?? null;
}

export function openRuntimeYouTubeCredentialStore(): YouTubeCredentialStore | null {
  return openRuntimeAnalysisCredentialStores()?.youtube ?? null;
}

export function openRuntimeStyleDnaEngineCredentialStore(): StyleDnaEngineCredentialStore | null {
  return openRuntimeAnalysisCredentialStores()?.engines ?? null;
}

export function openRuntimeDevkitSiteStore(): DevkitSiteStore | null {
  return openRuntimeAnalysisCredentialStores()?.devkit ?? null;
}

export function openRuntimeStyleDnaGenerationCredentialStore(): StyleDnaGenerationCredentialStore | null {
  return openRuntimeAnalysisCredentialStores()?.generators ?? null;
}
