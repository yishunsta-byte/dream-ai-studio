// BACKEND-FAL-REPLICATE-1210 3단계: Replicate 중계 어댑터 경계(합성 응답만, 실제 호출 없음).
import sharp from "sharp";
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createReplicateAdapter, replicateEstimate } = await import("@/lib/reference-analysis/style-dna-replicate-provider");
const { styleDnaFluxTest, styleDnaGeneratedTest } = await import("@/lib/reference-analysis/style-dna-contract");

const id = "qz5c0b1x9hrm80ctq6s9n7c3jw";
const key = "r8_0123456789abcdefABCDEF0123456789abcd";
const media = "https://replicate.delivery/xezq/abc/out.png";
const api = "https://api.replicate.com";
const json = (value: unknown, status = 200) => Response.json(value, { status });
const file = (bytes: Buffer, contentType = "image/png") => new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } });
let png: Buffer, webp: Buffer;
beforeAll(async () => {
  png = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#72a3b2" } }).png().toBuffer();
  webp = await sharp({ create: { width: 96, height: 64, channels: 3, background: "#aa5500" } }).webp().toBuffer();
});
const happy = (output: unknown = media) => vi.fn<typeof fetch>()
  .mockResolvedValueOnce(json({ id, status: "starting", urls: { get: "https://evil.invalid/x" } }, 201))
  .mockResolvedValueOnce(json({ id, status: "processing" })).mockResolvedValueOnce(json({ id, status: "succeeded", output }))
  .mockResolvedValueOnce(file(png));

describe("Replicate 예상 금액", () => {
  it("실행 $0.015 + 출력 1MP $0.015, 참조는 메가픽셀 올림 × $0.015", () => {
    expect(replicateEstimate()).toEqual({ priceTable: "replicate-flux-2-pro-2026-12-10", currency: "USD", unit: "micros", referenceCount: 0,
      outputMicros: 30_000, referenceMicros: 0, totalMicros: 30_000 });
    expect(replicateEstimate({ width: 1024, height: 1024 })).toMatchObject({ referenceCount: 1, referenceMicros: 15_000, totalMicros: 45_000 });
  });
});

describe("경로 계약", () => {
  const base = { requestId: "0f3c2a1e-9b7d-4c55-8e21-6a0b9c8d7e6f", authorized: true, credentialVersion: 1, revision: 1, expectedCostMicros: 30_000 };
  it("Replicate 경로는 FLUX.2 pro에만 있고 Seedream은 fal로만 받는다", () => {
    expect(styleDnaFluxTest.safeParse({ ...base, model: "flux-2-pro", route: "replicate" }).success).toBe(true);
    expect(styleDnaGeneratedTest.safeParse({ ...base, model: "seedream-5.5", route: "replicate" }).success).toBe(false);
    expect(styleDnaGeneratedTest.safeParse({ ...base, model: "seedream-5.5", route: "fal" }).success).toBe(true);
  });
});

describe("Replicate 어댑터", () => {
  it("한 번 제출하고, 우리가 만든 조회 주소로 묻고, replicate.delivery 파일은 키를 실어 받는다", async () => {
    const send = happy();
    const result = await createReplicateAdapter(send, { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "A warm street" });
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([
      `${api}/v1/models/black-forest-labs/flux-2-pro/predictions`, `${api}/v1/predictions/${id}`, `${api}/v1/predictions/${id}`, media]);
    const [, submit] = send.mock.calls[0];
    expect(JSON.parse(String(submit?.body))).toEqual({ input: { prompt: "A warm street", aspect_ratio: "custom", width: 1024, height: 1024,
      output_format: "png", safety_tolerance: 2 } });
    expect(new Headers(submit?.headers).get("cancel-after")).toBe("45s");
    expect(new Headers(submit?.headers).get("prefer")).toBeNull();
    for (const [, init] of send.mock.calls) {
      expect(init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${key}`);
    }
    expect(result.png).toEqual({ width: 1024, height: 1024, byteLength: png.length, sha256: createHash("sha256").update(png).digest("hex") });
    expect(result.source.bytes.equals(png)).toBe(true);
  });

  it("참조는 input_images에 data URI 한 장, 제출 응답이 바로 끝났으면 조회 없이 받는다, 한 칸 배열 출력도 받는다", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id, status: "succeeded", output: [media] }, 201)).mockResolvedValueOnce(file(png));
    await createReplicateAdapter(send, { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "p", reference: webp });
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).input.input_images).toEqual([`data:image/webp;base64,${webp.toString("base64")}`]);
  });

  it.each([
    "https://replicate.delivery.example.invalid/out.png",
    "https://replicate.delivery@evil.invalid/out.png",
    "http://replicate.delivery/out.png",
    "https://replicate.delivery:8443/out.png",
    "https://pbxt.replicate.com/out.png",
    "https://replicate.delivery/",
  ])("replicate.delivery 밖 결과 주소(%s)에는 키를 보내지 않는다", async url => {
    const send = happy(url);
    await expect(createReplicateAdapter(send, { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "invalid_model_response", keepPending: true });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("하위 도메인(pbxt.replicate.delivery)은 받는다, 출력이 둘 이상이면 받지 않는다", async () => {
    await expect(createReplicateAdapter(happy("https://pbxt.replicate.delivery/a/out.png"), { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "p" }))
      .resolves.toHaveProperty("usage.generatedImages", 1);
    await expect(createReplicateAdapter(happy([media, media]), { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "invalid_model_response" });
  });

  it("제출 실패를 나눈다: 429 혼잡, 402 잔액, 422 거절은 확정 실패이고 5xx·네트워크 끊김은 제출 불명", async () => {
    const run = (reply: () => Promise<Response>) => createReplicateAdapter(vi.fn<typeof fetch>().mockImplementationOnce(reply)).generate({ apiKey: key, prompt: "p" });
    await expect(run(async () => json({ detail: "Request was throttled." }, 429))).rejects.toMatchObject({ code: "provider_busy", keepPending: false });
    await expect(run(async () => json({}, 402))).rejects.toMatchObject({ code: "provider_credit_exhausted", keepPending: false });
    await expect(run(async () => json({}, 422))).rejects.toMatchObject({ code: "provider_rejected", keepPending: false });
    await expect(run(async () => json({}, 502))).rejects.toMatchObject({ code: "generation_submission_unknown", keepPending: true });
    await expect(run(async () => { throw new Error("lost"); })).rejects.toMatchObject({ code: "generation_submission_unknown", keepPending: true });
  });

  it("failed는 확정 실패(내용 정책은 content_rejected), canceled는 확정 실패, 다른 id 응답은 결과 불명", async () => {
    const end = (state: object) => vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id, status: "starting" }, 201)).mockResolvedValueOnce(json({ id, ...state }));
    const run = (send: typeof fetch) => createReplicateAdapter(send, { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "p" });
    await expect(run(end({ status: "failed", error: "NSFW content detected" }))).rejects.toMatchObject({ code: "content_rejected", keepPending: false });
    await expect(run(end({ status: "failed", error: "E9243 Error Starting Prediction" }))).rejects.toMatchObject({ code: "provider_rejected", keepPending: false });
    await expect(run(end({ status: "canceled" }))).rejects.toMatchObject({ code: "provider_rejected", keepPending: false });
    const mismatchedPoll = end({ id: "other0000", status: "processing" }).mockResolvedValueOnce(json({}, 202));
    await expect(run(mismatchedPoll)).rejects.toMatchObject({ code: "invalid_model_response", keepPending: true });
    expect(mismatchedPoll.mock.calls.map(([url]) => String(url)).filter(url => url.endsWith("/cancel")))
      .toEqual([`${api}/v1/predictions/${id}/cancel`]);
  });

  it("조회의 일시 오류는 제출을 반복하지 않고 다시 묻고, 마감까지 안 끝나면 결과 분실로 남긴다", async () => {
    const retry = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id, status: "starting" }, 201)).mockRejectedValueOnce(new Error("net"))
      .mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json({ id, status: "succeeded", output: media })).mockResolvedValueOnce(file(png));
    await expect(createReplicateAdapter(retry, { pollDelayMs: 1 }).generate({ apiKey: key, prompt: "p" })).resolves.toBeTruthy();
    expect(retry.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    const slow = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id, status: "starting" }, 201)).mockImplementation(async () => json({ id, status: "processing" }));
    await expect(createReplicateAdapter(slow, { deadlineMs: 12, pollDelayMs: 4 }).generate({ apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "generation_result_lost", keepPending: true });
    // 결과를 잃고 떠날 때 예측을 취소한다(Cancel-After 45초 전의 빈틈 막기). 제출 POST 하나 + 취소 POST 하나.
    const posts = slow.mock.calls.filter(([, init]) => init?.method === "POST").map(([url]) => String(url));
    expect(posts).toEqual([`${api}/v1/models/black-forest-labs/flux-2-pro/predictions`, `${api}/v1/predictions/${id}/cancel`]);
  });

  it("받은 예측 번호가 이상하면 조회하지 않는다", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id: "../x", status: "starting" }, 201));
    await expect(createReplicateAdapter(send).generate({ apiKey: key, prompt: "p" })).rejects.toMatchObject({ code: "invalid_model_response", keepPending: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("결과 파일 실패·크기 다름은 결과 불명으로 남긴다", async () => {
    const small = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#000" } }).png().toBuffer();
    for (const reply of [() => json({}, 403), () => file(png, "text/plain"), () => file(small)]) {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ id, status: "succeeded", output: media }, 201)).mockResolvedValueOnce(reply());
      await expect(createReplicateAdapter(send).generate({ apiKey: key, prompt: "p" })).rejects.toMatchObject({ keepPending: true });
    }
  });

  it("보내기 전에 막는다: 잘못된 키 글자·이미 취소된 요청", async () => {
    const send = vi.fn<typeof fetch>();
    const adapter = createReplicateAdapter(send);
    await expect(adapter.generate({ apiKey: "key:with:colon", prompt: "p" })).rejects.toMatchObject({ code: "generation_not_sent" });
    await expect(adapter.generate({ apiKey: key, prompt: "p", outerSignal: AbortSignal.abort() })).rejects.toMatchObject({ code: "generation_not_sent" });
    expect(send).not.toHaveBeenCalled();
  });
});
