import "server-only";

import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { z } from "zod";
import { readBounded } from "./read-bounded-body";
import { styleDnaRelayModelIds, type StyleDnaGenerationEstimate, type StyleDnaGenerationFailure } from "./style-dna-contract";
import { FluxGenerationError, fluxEstimate } from "./style-dna-flux-provider";
import { measureStyleDnaImage, styleDnaProviderOriginal } from "./style-dna-provider";
import type { SeedreamCredentials } from "./style-dna-seedream-provider";

// BACKEND-FAL-REPLICATE-1210 2단계: fal.ai 중계로 Seedream 5.5·FLUX.2 pro 시험 이미지를 만든다(합성 공급자로만 검증).
// 근거(2026-12-10 열람): fal.ai/docs/model-apis/model-endpoints/queue, 각 모델 /api 페이지와 가격 안내.
// - 제출 POST https://queue.fal.run/<엔드포인트>, Authorization: Key <키> → request_id
// - 상태 GET https://queue.fal.run/<소유자>/<앱>/requests/<id>/status (IN_QUEUE·IN_PROGRESS·COMPLETED, 실패는 COMPLETED + error)
// - 결과 GET https://queue.fal.run/<소유자>/<앱>/requests/<id> → { images: [{ url, ... }] }
//   상태·결과 주소는 문서 형식대로 우리가 만든다(응답의 주소를 따라가지 않는다). 키는 queue.fal.run에만 싣는다.
// - 결과 이미지는 공개 주소라 키 없이 받는다. fal 저장소(*.fal.media, storage.googleapis.com/falserverless/)만 허용한다.
// - 참조 이미지는 edit 엔드포인트의 image_urls에 data URI 한 장으로 싣는다.
// 가격(모델 페이지 문구): Seedream 5.5 출력 1K $0.03/장 + 참조 $0.012/장(edit),
// FLUX.2 pro 첫 출력 메가픽셀 $0.03 + 추가 입력·출력 메가픽셀 $0.015(올림, 1MP=1024×1024) — BFL 직접 연결과 같은 식.
export const falRoutes = {
  "seedream-5.5": { endpoint: "bytedance/seedream/v5.5/text-to-image", edit: "bytedance/seedream/v5.5/edit", app: "bytedance/seedream",
    modelId: styleDnaRelayModelIds.fal["seedream-5.5"], priceTable: "fal-seedream-v5.5-2026-12-10" },
  "flux-2-pro": { endpoint: "fal-ai/flux-2-pro", edit: "fal-ai/flux-2-pro/edit", app: "fal-ai/flux-2-pro",
    modelId: styleDnaRelayModelIds.fal["flux-2-pro"], priceTable: "fal-flux-2-pro-2026-12-10" },
} as const;
export type FalModel = keyof typeof falRoutes;
export const falQueueOrigin = "https://queue.fal.run";
export const falOutput = { width: 1024, height: 1024, size: "1024x1024" } as const;
const maxImageBytes = 16 * 1024 ** 2;
const maxJsonBytes = 64 * 1024;
const requestId = z.string().regex(/^[A-Za-z0-9-]{1,128}$/);
const accepted = z.object({ request_id: requestId });
const status = z.object({ status: z.enum(["IN_QUEUE", "IN_PROGRESS", "COMPLETED"]), error: z.unknown().optional(),
  error_type: z.unknown().optional() });
const output = z.object({ images: z.array(z.object({ url: z.string() })).min(1) });

type Dimensions = { width: number; height: number };

/** fal 경로 예상 금액(정수 USD micros). 실제 청구와 별개다. */
export function falEstimate(model: FalModel, reference?: Dimensions): StyleDnaGenerationEstimate {
  const priceTable = falRoutes[model].priceTable;
  if (model === "flux-2-pro") return { ...fluxEstimate(reference), priceTable };
  const referenceMicros = reference ? 12_000 : 0;
  return { priceTable, currency: "USD", unit: "micros", referenceCount: reference ? 1 : 0, outputMicros: 30_000, referenceMicros,
    totalMicros: 30_000 + referenceMicros };
}

const queueUrl = (model: FalModel, id: string, tail = "") => `${falQueueOrigin}/${falRoutes[model].app}/requests/${id}${tail}`;

function mediaUrl(raw: string) {
  if (raw.length > 4096 || /[\\\s]/.test(raw)) throw new FluxGenerationError("invalid_model_response", true);
  const url = new URL(raw);
  const host = url.hostname;
  const allowed = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*fal\.media$/.test(host)
    || (host === "storage.googleapis.com" && url.pathname.startsWith("/falserverless/"));
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || !allowed || url.pathname === "/") {
    throw new FluxGenerationError("invalid_model_response", true);
  }
  return url;
}

export async function boundedResponse(response: Response, limit: number, signal: AbortSignal) {
  if (Number(response.headers.get("content-length")) > limit) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Oversized provider response");
  }
  const bytes = await readBounded(response.body, limit, signal);
  if (!bytes?.length) throw new Error("Invalid provider response size");
  return bytes;
}

export async function providerJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    void response.body?.cancel().catch(() => {});
    throw new Error("Invalid provider response type");
  }
  return JSON.parse((await boundedResponse(response, maxJsonBytes, signal)).toString("utf8"));
}

// 끝난 요청의 오류 분류: 내용 정책이면 content_rejected, 그 밖은 provider_rejected(둘 다 결과 확정 실패).
export function completedFailure(error: unknown, type: unknown): StyleDnaGenerationFailure {
  const text = `${typeof type === "string" ? type : ""} ${typeof error === "string" ? error : ""}`.toLowerCase();
  return /content|policy|nsfw|safety|moderat/.test(text) ? "content_rejected" : "provider_rejected";
}

export async function referenceUri(reference: Buffer) {
  const { format } = await sharp(reference, { limitInputPixels: 16 * 1024 ** 2 }).metadata();
  if (format !== "webp" && format !== "png" && format !== "jpeg") throw new FluxGenerationError("generation_not_sent", false);
  return `data:image/${format};base64,${reference.toString("base64")}`;
}

export function createFalAdapter(send: typeof fetch, options: { deadlineMs?: number; pollDelayMs?: number } = {}) {
  const deadlineMs = Math.min(40_000, Math.max(1, options.deadlineMs ?? 40_000));
  const pollDelayMs = Math.max(1, options.pollDelayMs ?? 500);
  return { async generate({ model, apiKey, prompt, reference, outerSignal }: {
    model: FalModel; apiKey: string; prompt: string; reference?: Buffer; outerSignal?: AbortSignal;
  }) {
    if (outerSignal?.aborted || !/^[\x21-\x7e]{1,1024}$/.test(apiKey) || !Object.hasOwn(falRoutes, model)
      || (reference && reference.length > maxImageBytes)) {
      throw new FluxGenerationError("generation_not_sent", false);
    }
    const route = falRoutes[model];
    const image = reference ? await referenceUri(reference) : undefined;
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = outerSignal ? AbortSignal.any([outerSignal, timeout]) : timeout;
    const fetchOptions = { signal, cache: "no-store", credentials: "omit", redirect: "error" } as const;
    const authorized = { authorization: `Key ${apiKey}`, accept: "application/json" };
    let received = false;
    let submitted: string | undefined;
    const cancel = (id: string) => Promise.resolve().then(() => send(queueUrl(model, id, "/cancel"), { method: "PUT", headers: authorized,
      signal: AbortSignal.timeout(3_000), cache: "no-store", credentials: "omit", redirect: "error" })).then(reply => { void reply.body?.cancel().catch(() => {}); }, () => {});
    try {
      const body = { prompt, image_size: { width: falOutput.width, height: falOutput.height }, output_format: "png", enable_safety_checker: true,
        ...(model === "seedream-5.5" && { num_images: 1, watermark: false }), ...(image && { image_urls: [image] }) };
      const response = await send(`${falQueueOrigin}/${image ? route.edit : route.endpoint}`, { ...fetchOptions, method: "POST",
        headers: { ...authorized, "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 429) throw new FluxGenerationError("provider_busy", false);
        if (response.status === 402) throw new FluxGenerationError("provider_credit_exhausted", false);
        if ([400, 401, 403, 404, 422].includes(response.status)) throw new FluxGenerationError("provider_rejected", false);
        throw new FluxGenerationError("generation_submission_unknown", true);
      }
      received = true;
      const { request_id: id } = accepted.parse(await providerJson(response, signal));
      submitted = id;
      let done = false;
      for (let checks = 0; checks < 80 && !done; checks++) {
        signal.throwIfAborted();
        if (checks > 0) await wait(pollDelayMs, undefined, { signal });
        const polled = await send(queueUrl(model, id, "/status"), { ...fetchOptions, headers: authorized }).catch(() => undefined);
        if (!polled) continue;
        if (!polled.ok) {
          void polled.body?.cancel().catch(() => {});
          if (polled.status !== 404 && polled.status !== 429 && polled.status < 500) throw new FluxGenerationError("generation_result_lost", true);
          continue;
        }
        const state = status.parse(await providerJson(polled, signal));
        if (state.status !== "COMPLETED") continue;
        if (state.error !== undefined && state.error !== null) throw new FluxGenerationError(completedFailure(state.error, state.error_type), false);
        done = true;
        submitted = undefined; // 끝난 작업은 취소할 것이 없다
      }
      if (!done) throw new FluxGenerationError("generation_result_lost", true);
      const result = await send(queueUrl(model, id), { ...fetchOptions, headers: authorized });
      if (!result.ok) {
        void result.body?.cancel().catch(() => {});
        if (result.status === 422) throw new FluxGenerationError("provider_rejected", false);
        throw new FluxGenerationError("generation_result_lost", true);
      }
      const download = mediaUrl(output.parse(await providerJson(result, signal)).images[0].url);
      signal.throwIfAborted();
      // 결과 이미지 주소는 공개 주소다: 키를 싣지 않는다.
      const file = await send(download.href, { ...fetchOptions, headers: { accept: "image/png" } });
      if (file.status === 401 || file.status === 403 || file.status === 404 || file.status === 410) {
        void file.body?.cancel().catch(() => {});
        throw new FluxGenerationError("generation_result_lost", true);
      }
      const contentType = file.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (!file.ok || (contentType !== "image/png" && contentType !== "application/octet-stream")) {
        void file.body?.cancel().catch(() => {});
        throw new FluxGenerationError("invalid_model_response", true);
      }
      const bytes = await boundedResponse(file, maxImageBytes, signal);
      const { width, height, pages, format } = await sharp(bytes, { limitInputPixels: 1024 ** 2 }).metadata();
      if (format !== "png" || width !== falOutput.width || height !== falOutput.height || (pages ?? 1) !== 1) {
        throw new FluxGenerationError("invalid_model_response", true);
      }
      const measured = await measureStyleDnaImage(bytes, "image/png", falOutput.width);
      const source = await styleDnaProviderOriginal(bytes, "image/png");
      signal.throwIfAborted();
      return { image: measured, source, png: { sha256: createHash("sha256").update(bytes).digest("hex"), width, height, byteLength: bytes.length },
        usage: { generatedImages: 1 } };
    } catch (error) {
      const failure = error instanceof FluxGenerationError ? error : new FluxGenerationError(received
        ? signal.aborted ? "generation_result_lost" : "invalid_model_response"
        : "generation_submission_unknown", true);
      // 결과를 잃은 채 떠나면 공급자 쪽 작업이 계속 돌아 청구될 수 있다: 받아 둔 번호로 취소를 한 번만 보낸다(3초, 실패는 무시).
      if (submitted && failure.code === "generation_result_lost") await cancel(submitted);
      throw failure;
    }
  } };
}

export type FalGenerator = { credentials: SeedreamCredentials; adapter: ReturnType<typeof createFalAdapter> };
