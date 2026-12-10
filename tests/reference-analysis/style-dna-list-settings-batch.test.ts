// BACKEND-STYLE-DNA-LIST-QUEUE-1210: 목록의 설정 읽기 세 가지(Gemini·분석 엔진·생성 키)를 거래 하나로 묶는다.
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { createAnalysisCredentialStores, readGeminiCredentialKeyRing } = await import("@/lib/reference-analysis/analysis-credential-store");

const owner = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const other = "20000000-0000-4000-8000-000000000002";
const ring = readGeminiCredentialKeyRing(JSON.stringify({ primary: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64url") } }));
const updated = new Date("2026-12-01T00:00:00.000Z");
const generationRows = [{ provider: "byteplus", version: 3, updated_at: updated, key_id: "k1" }, { provider: "bfl", version: 2, updated_at: updated, key_id: "k1" }];

type Answer = (sql: string, params: unknown[]) => unknown[] | Promise<unknown[]>;
const table = (sql: string) => /FROM (\S+)/.exec(sql)?.[1];

// 연결마다 받은 문장을 남기는 가짜 풀. connect는 gate가 열릴 때까지 기다린다(쉰 뒤 새 연결처럼).
function fakePool(answer: Answer = () => []) {
  const sessions: string[][] = [];
  let open!: () => void;
  const gate = new Promise<void>(resolve => { open = resolve; });
  const pool = {
    connect: vi.fn(async () => {
      const log: string[] = [];
      sessions.push(log);
      await gate;
      return Object.assign(new EventEmitter(), {
        release: vi.fn(),
        query: vi.fn(async (sql: string, params: unknown[] = []) => {
          log.push(sql.startsWith("SELECT current_user") ? "IDENTITY" : sql.startsWith("SELECT set_config") ? "OWNER"
            : sql.startsWith("SET LOCAL") ? "SET" : sql.startsWith("SELECT") ? `SELECT ${table(sql)}` : sql);
          if (sql.includes("AS allowed")) return { rows: [{ allowed: true }], rowCount: 1 };
          if (!sql.startsWith("SELECT") || sql.startsWith("SELECT set_config")) return { rows: [], rowCount: 0 };
          const rows = await answer(sql, params);
          return { rows, rowCount: rows.length };
        }),
      });
    }),
  };
  return { pool, sessions, open };
}

const head = ["BEGIN READ ONLY", "SET", "IDENTITY", "OWNER"];
const gem = "SELECT dream_gemini_credentials.credentials";
const eng = "SELECT dream_gemini_credentials.style_dna_engine_credentials";
const gen = "SELECT dream_gemini_credentials.style_dna_generation_credentials";

describe("설정 목록 읽기 묶기", () => {
  it("같은 계정의 세 읽기가 연결을 기다리는 동안 모이면 연결·역할 검사 한 번에 표마다 한 번씩 읽는다", async () => {
    const { pool, sessions, open } = fakePool((sql) => sql.includes("generation") ? generationRows : []);
    const { gemini, engines, generators } = createAnalysisCredentialStores(pool as never, ring);
    const reads = Promise.all([gemini.metadata(owner), engines.metadata(owner), generators.metadata(owner)]);
    open();
    expect(await reads).toEqual([[], {}, { byteplus: { version: 3, updatedAt: updated.toISOString() }, bfl: { version: 2, updatedAt: updated.toISOString() } }]);
    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(sessions).toEqual([[...head, gem, eng, gen, "COMMIT"]]);
  });

  it("혼자 읽으면 예전과 같은 거래 한 번이다", async () => {
    const { pool, sessions, open } = fakePool();
    open();
    const { engines } = createAnalysisCredentialStores(pool as never, ring);
    expect(await engines.metadata(owner)).toEqual({});
    expect(sessions).toEqual([[...head, eng, "COMMIT"]]);
  });

  it("같은 종류를 두 번 찾아도 SELECT는 한 번이고 둘 다 같은 값을 받는다", async () => {
    const { pool, sessions, open } = fakePool((sql) => sql.includes("generation") ? generationRows : []);
    const { generators } = createAnalysisCredentialStores(pool as never, ring);
    const reads = Promise.all([generators.metadata(owner), generators.metadata(owner)]);
    open();
    const [a, b] = await reads;
    expect(a).toEqual(b);
    expect(sessions).toEqual([[...head, gen, "COMMIT"]]);
  });

  it("다른 계정은 묶지 않는다", async () => {
    const { pool, sessions, open } = fakePool();
    const { gemini, engines } = createAnalysisCredentialStores(pool as never, ring);
    const reads = Promise.all([gemini.metadata(owner), engines.metadata(other)]);
    open();
    await reads;
    expect(pool.connect).toHaveBeenCalledTimes(2);
    expect(sessions.map(log => log.filter(item => item.startsWith("SELECT d")))).toEqual([[gem], [eng]]);
  });

  it("본 질의가 시작된 뒤에 온 읽기는 합류하지 않고 새 거래로 읽는다(늘 요청 뒤 값)", async () => {
    let version = 3;
    let reached!: () => void, resume!: () => void;
    const started = new Promise<void>(resolve => { reached = resolve; });
    const hold = new Promise<void>(resolve => { resume = resolve; });
    const { pool, sessions, open } = fakePool(async (sql) => {
      if (sql.includes("engine")) { reached(); await hold; }
      return sql.includes("generation") ? [{ ...generationRows[0], version }] : [];
    });
    const { engines, generators } = createAnalysisCredentialStores(pool as never, ring);
    open();
    const first = engines.metadata(owner);
    await started;
    version = 4;
    const late = generators.metadata(owner);
    resume();
    await first;
    expect(await late).toEqual({ byteplus: { version: 4, updatedAt: updated.toISOString() } });
    expect(sessions).toEqual([[...head, eng, "COMMIT"], [...head, gen, "COMMIT"]]);
  });

  it("묶은 거래가 실패하면 따로 다시 읽어 실패한 읽기만 저장소 오류로 끝난다", async () => {
    let engineCalls = 0;
    const { pool, sessions, open } = fakePool((sql) => {
      if (sql.includes("engine")) { engineCalls++; throw new Error("relation missing"); }
      return sql.includes("generation") ? generationRows : [];
    });
    const { gemini, engines, generators } = createAnalysisCredentialStores(pool as never, ring);
    const reads = Promise.allSettled([gemini.metadata(owner), engines.metadata(owner), generators.metadata(owner)]);
    open();
    const [g, e, n] = await reads;
    expect(g).toEqual({ status: "fulfilled", value: [] });
    expect(e).toMatchObject({ status: "rejected", reason: new Error("Analysis credential store unavailable") });
    expect(n).toMatchObject({ status: "fulfilled", value: { byteplus: { version: 3 } } });
    expect(engineCalls).toBe(2);
    expect(sessions[0]).toEqual([...head, gem, eng, "ROLLBACK"]);
    expect(sessions).toHaveLength(4);
  });

  it("혼자 읽다 실패하면 다시 읽지 않고 저장소 오류다", async () => {
    const { pool, open } = fakePool(() => { throw new Error("down"); });
    open();
    const { gemini } = createAnalysisCredentialStores(pool as never, ring);
    await expect(gemini.metadata(owner)).rejects.toThrow("Analysis credential store unavailable");
    expect(pool.connect).toHaveBeenCalledTimes(1);
  });

  it("한 표의 이상 행은 그 읽기만 저장소 오류로 끝내고 다른 읽기는 값을 받는다", async () => {
    const { pool, sessions, open } = fakePool((sql) => sql.includes("generation") ? [{ ...generationRows[0], key_id: "unknown" }] : []);
    const { gemini, generators } = createAnalysisCredentialStores(pool as never, ring);
    const reads = Promise.allSettled([gemini.metadata(owner), generators.metadata(owner)]);
    open();
    const [g, n] = await reads;
    expect(g).toEqual({ status: "fulfilled", value: [] });
    expect(n).toMatchObject({ status: "rejected", reason: new Error("Analysis credential store unavailable") });
    expect(sessions).toEqual([[...head, gem, gen, "COMMIT"]]);
  });

  it("잘못된 계정 번호는 연결 없이 저장소 오류이고, 다음 읽기는 새로 묶인다", async () => {
    const { pool, open } = fakePool();
    open();
    const { gemini, engines } = createAnalysisCredentialStores(pool as never, ring);
    await expect(Promise.all([gemini.metadata("not-a-guid"), engines.metadata("not-a-guid")])).rejects.toThrow("Analysis credential store unavailable");
    expect(pool.connect).not.toHaveBeenCalled();
    expect(await engines.metadata(owner)).toEqual({});
    expect(pool.connect).toHaveBeenCalledTimes(1);
  });

  it("실제 pg Pool(max 2)에서 세 읽기가 연결 하나만 쓰고 줄을 서지 않는다", async () => {
    const { Pool } = await import("pg");
    const peaks = { total: 0, waiting: 0 };
    class OfflineClient extends EventEmitter {
      _queryable = true;
      _ending = false;
      connect(callback?: (error?: Error) => void) { if (callback) { setImmediate(() => callback()); return; } return Promise.resolve(); }
      query(sql: string) {
        peaks.total = Math.max(peaks.total, pool.totalCount);
        peaks.waiting = Math.max(peaks.waiting, pool.waitingCount);
        return Promise.resolve(sql.includes("AS allowed") ? { rows: [{ allowed: true }], rowCount: 1 } : { rows: [], rowCount: 0 });
      }
      end(callback?: () => void) { if (callback) { setImmediate(callback); return; } return Promise.resolve(); }
    }
    const pool = new Pool({ max: 2, Client: OfflineClient as never });
    const { gemini, engines, generators } = createAnalysisCredentialStores(pool, ring);
    await Promise.all([gemini.metadata(owner), engines.metadata(owner), generators.metadata(owner)]);
    expect(peaks).toEqual({ total: 1, waiting: 0 });
    await pool.end();
  });
});
