// BACKEND-FAL-REPLICATE-1210 2단계: fal.ai 중계 어댑터 경계(합성 응답만, 실제 호출 없음).
import sharp from "sharp";
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createFalAdapter, falEstimate } = await import("@/lib/reference-analysis/style-dna-fal-provider");

const id = "764cabcf-b745-4b3e-ae38-1200304cf45b";
const key = "0f3c2a1e-9b7d-4c55-8e21-6a0b9c8d7e6f:0123456789abcdef0123456789abcdef";
const media = "https://v3.fal.media/files/synthetic/out.png";
const json = (value: unknown, status = 200) => Response.json(value, { status });
const file = (bytes: Buffer, contentType = "image/png") => new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } });
let png: Buffer, webp: Buffer;
beforeAll(async () => {
  png = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#72a3b2" } }).png().toBuffer();
  webp = await sharp({ create: { width: 96, height: 64, channels: 3, background: "#aa5500" } }).webp().toBuffer();
});
const happy = (url = media) => vi.fn<typeof fetch>().mockResolvedValueOnce(json({ request_id: id, status_url: "https://evil.invalid/x" }))
  .mockResolvedValueOnce(json({ status: "IN_QUEUE", queue_position: 1 })).mockResolvedValueOnce(json({ status: "COMPLETED" }))
  .mockResolvedValueOnce(json({ images: [{ url, content_type: "image/png" }] })).mockResolvedValueOnce(file(png));

describe("fal 예상 금액", () => {
  it("Seedream 5.5는 장당 $0.03에 참조 $0.012, FLUX.2 pro는 BFL과 같은 메가픽셀 식", () => {
    expect(falEstimate("seedream-5.5")).toEqual({ priceTable: "fal-seedream-v5.5-2026-12-10", currency: "USD", unit: "micros", referenceCount: 0,
      outputMicros: 30_000, referenceMicros: 0, totalMicros: 30_000 });
    expect(falEstimate("seedream-5.5", { width: 3000, height: 3000 })).toMatchObject({ referenceCount: 1, referenceMicros: 12_000, totalMicros: 42_000 });
    expect(falEstimate("flux-2-pro")).toMatchObject({ priceTable: "fal-flux-2-pro-2026-12-10", totalMicros: 30_000 });
    expect(falEstimate("flux-2-pro", { width: 1024, height: 1024 })).toMatchObject({ referenceMicros: 15_000, totalMicros: 45_000 });
  });
});

describe("fal 어댑터", () => {
  it("한 번 제출하고, 문서 형식의 상태·결과 주소에만 키를 싣고, 결과 이미지는 키 없이 받는다", async () => {
    const send = happy();
    const result = await createFalAdapter(send, { pollDelayMs: 1 }).generate({ model: "seedream-5.5", apiKey: key, prompt: "A warm street" });
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([
      "https://queue.fal.run/bytedance/seedream/v5.5/text-to-image",
      `https://queue.fal.run/bytedance/seedream/requests/${id}/status`, `https://queue.fal.run/bytedance/seedream/requests/${id}/status`,
      `https://queue.fal.run/bytedance/seedream/requests/${id}`, media]);
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({ prompt: "A warm street", image_size: { width: 1024, height: 1024 },
      output_format: "png", enable_safety_checker: true, num_images: 1, watermark: false });
    for (const [url, init] of send.mock.calls) {
      expect(init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
      expect(new Headers(init?.headers).get("authorization")).toBe(String(url) === media ? null : `Key ${key}`);
    }
    expect(result.png).toEqual({ width: 1024, height: 1024, byteLength: png.length, sha256: createHash("sha256").update(png).digest("hex") });
    expect(result.image).toMatchObject({ width: 1024, height: 1024, mime: "image/webp" });
    expect(result.source.bytes.equals(png)).toBe(true);
  });

  it("참조가 있으면 edit 엔드포인트에 data URI 한 장으로 보내고, FLUX는 앱 경로로 상태를 묻는다", async () => {
    const send = happy();
    await createFalAdapter(send, { pollDelayMs: 1 }).generate({ model: "flux-2-pro", apiKey: key, prompt: "p", reference: webp });
    expect(String(send.mock.calls[0][0])).toBe("https://queue.fal.run/fal-ai/flux-2-pro/edit");
    expect(String(send.mock.calls[1][0])).toBe(`https://queue.fal.run/fal-ai/flux-2-pro/requests/${id}/status`);
    const body = JSON.parse(String(send.mock.calls[0][1]?.body));
    expect(body).toEqual({ prompt: "p", image_size: { width: 1024, height: 1024 }, output_format: "png", enable_safety_checker: true,
      image_urls: [`data:image/webp;base64,${webp.toString("base64")}`] });
  });

  it.each([
    "https://v3.fal.media.example.invalid/out.png",
    "https://fal.media@evil.invalid/out.png",
    "http://v3.fal.media/out.png",
    "https://v3.fal.media:8443/out.png",
    "https://storage.googleapis.com/other-bucket/out.png",
    "https://v3.fal.media/",
  ])("fal 저장소 밖 결과 주소(%s)는 받지 않는다", async url => {
    const send = happy(url);
    await expect(createFalAdapter(send, { pollDelayMs: 1 }).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "invalid_model_response", keepPending: true });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("storage.googleapis.com/falserverless 결과는 받는다", async () => {
    const send = happy("https://storage.googleapis.com/falserverless/outputs/a.png");
    await expect(createFalAdapter(send, { pollDelayMs: 1 }).generate({ model: "flux-2-pro", apiKey: key, prompt: "p" })).resolves.toHaveProperty("usage.generatedImages", 1);
  });

  it("제출 실패를 나눈다: 429 혼잡, 402 잔액, 401 거절은 확정 실패이고 5xx·네트워크 끊김은 제출 불명", async () => {
    const run = (reply: () => Promise<Response>) => createFalAdapter(vi.fn<typeof fetch>().mockImplementationOnce(reply)).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" });
    await expect(run(async () => json({}, 429))).rejects.toMatchObject({ code: "provider_busy", keepPending: false });
    await expect(run(async () => json({}, 402))).rejects.toMatchObject({ code: "provider_credit_exhausted", keepPending: false });
    await expect(run(async () => json({}, 401))).rejects.toMatchObject({ code: "provider_rejected", keepPending: false });
    await expect(run(async () => json({}, 502))).rejects.toMatchObject({ code: "generation_submission_unknown", keepPending: true });
    await expect(run(async () => { throw new Error("lost"); })).rejects.toMatchObject({ code: "generation_submission_unknown", keepPending: true });
  });

  it("끝난 요청의 오류는 확정 실패로, 내용 정책은 content_rejected로 나눈다", async () => {
    const done = (state: object) => vi.fn<typeof fetch>().mockResolvedValueOnce(json({ request_id: id })).mockResolvedValueOnce(json({ status: "COMPLETED", ...state }));
    await expect(createFalAdapter(done({ error: "Content policy violation", error_type: "content_policy_violation" })).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "content_rejected", keepPending: false });
    await expect(createFalAdapter(done({ error: "Internal", error_type: "internal_error" })).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "provider_rejected", keepPending: false });
  });

  it("상태 조회의 일시 오류는 제출을 반복하지 않고 다시 묻고, 마감까지 안 끝나면 결과 분실로 남긴다", async () => {
    const retry = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ request_id: id })).mockRejectedValueOnce(new Error("net"))
      .mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json({ status: "COMPLETED" }))
      .mockResolvedValueOnce(json({ images: [{ url: media }] })).mockResolvedValueOnce(file(png));
    await expect(createFalAdapter(retry, { pollDelayMs: 1 }).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" })).resolves.toBeTruthy();
    expect(retry.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
    const slow = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ request_id: id })).mockImplementation(async () => json({ status: "IN_PROGRESS" }));
    await expect(createFalAdapter(slow, { deadlineMs: 12, pollDelayMs: 4 }).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" }))
      .rejects.toMatchObject({ code: "generation_result_lost", keepPending: true });
    // 결과를 잃고 떠날 때 공급자 작업을 취소한다(청구 막기). 제출은 한 번뿐이다.
    const cancels = slow.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(cancels.map(([url]) => String(url))).toEqual([`https://queue.fal.run/bytedance/seedream/requests/${id}/cancel`]);
    expect(new Headers(cancels[0][1]?.headers).get("authorization")).toBe(`Key ${key}`);
    expect(slow.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it.each([
    () => json({ request_id: "../x" }),
    () => new Response("not json", { headers: { "content-type": "text/plain" } }),
  ])("받은 요청 번호가 이상하면 상태를 묻지 않는다", async reply => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(reply());
    await expect(createFalAdapter(send).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" })).rejects.toMatchObject({ code: "invalid_model_response", keepPending: true });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("결과 이미지 실패·크기 다름·리다이렉트는 결과 불명으로 남긴다", async () => {
    const small = await sharp({ create: { width: 512, height: 512, channels: 3, background: "#000" } }).png().toBuffer();
    for (const reply of [() => json({}, 403), () => new Response(null, { status: 302, headers: { location: "https://x.invalid" } }), () => file(png, "text/plain"), () => file(small)]) {
      const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ request_id: id })).mockResolvedValueOnce(json({ status: "COMPLETED" }))
        .mockResolvedValueOnce(json({ images: [{ url: media }] })).mockResolvedValueOnce(reply());
      await expect(createFalAdapter(send).generate({ model: "seedream-5.5", apiKey: key, prompt: "p" })).rejects.toMatchObject({ keepPending: true });
    }
  });

  it("보내기 전에 막는다: 잘못된 키 글자·모르는 모델·이미 취소된 요청", async () => {
    const send = vi.fn<typeof fetch>();
    const adapter = createFalAdapter(send);
    await expect(adapter.generate({ model: "seedream-5.5", apiKey: "key with space", prompt: "p" })).rejects.toMatchObject({ code: "generation_not_sent" });
    await expect(adapter.generate({ model: "other" as never, apiKey: key, prompt: "p" })).rejects.toMatchObject({ code: "generation_not_sent" });
    await expect(adapter.generate({ model: "seedream-5.5", apiKey: key, prompt: "p", outerSignal: AbortSignal.abort() })).rejects.toMatchObject({ code: "generation_not_sent" });
    expect(send).not.toHaveBeenCalled();
  });
});
