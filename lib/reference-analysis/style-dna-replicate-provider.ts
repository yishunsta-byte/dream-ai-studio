import "server-only";

import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import { z } from "zod";
import { styleDnaRelayModelIds, type StyleDnaGenerationEstimate } from "./style-dna-contract";
import { boundedResponse, completedFailure, providerJson, referenceUri } from "./style-dna-fal-provider";
import { FluxGenerationError, fluxEstimate } from "./style-dna-flux-provider";
import { measureStyleDnaImage, styleDnaProviderOriginal } from "./style-dna-provider";
import type { SeedreamCredentials } from "./style-dna-seedream-provider";

// BACKEND-FAL-REPLICATE-1210 3단계: Replicate로 FLUX.2 pro 시험 이미지를 만든다(합성 공급자로만 검증).
// 근거(2026-12-10 열람): replicate.com/black-forest-labs/flux-2-pro(입력·출력 스키마, 가격), replicate.com/docs/reference/http.
// - 제출 POST https://api.replicate.com/v1/models/black-forest-labs/flux-2-pro/predictions, Authorization: Bearer <토큰>
//   본문 { input: {...} }. Prefer: wait는 쓰지 않는다(연결이 오래 열린 채 끊기면 제출 여부를 모르게 된다) → 바로 받은 id로 조회.
//   Cancel-After: 45s — 우리 마감(40초)을 넘겨 버려진 예측이 계속 돌지 않게 공급자 쪽에서 끊는다(최소 5초).
// - 조회 GET https://api.replicate.com/v1/predictions/<id> (starting·processing·succeeded·failed·canceled).
//   조회 주소는 우리가 만든다(urls.get을 따라가지 않는다).
// - 출력은 uri 하나. 파일은 replicate.delivery와 그 하위 도메인에서 나오고, 문서대로 받을 때도 Authorization이 필요하다.
//   그래서 호스트를 엄격히 검사한 뒤에만 키를 싣는다.
// - 입력: prompt, aspect_ratio "custom" + width·height 1024(16의 배수), output_format "png", safety_tolerance 2(기본),
//   참조는 input_images(최대 8장) data URI 한 장.
// 가격(모델 페이지): 실행 $0.015 + 입력 이미지 메가픽셀당 $0.015 + 출력 이미지 메가픽셀당 $0.015.
//   출력 1024×1024 → $0.030. 메가픽셀 세는 방식(올림·1MP 기준)은 공개 문서에 없어 BFL 직접 연결과 같은 식(올림, 1MP=1024²)으로
//   예상한다 — 첫 실제 생성에서 청구와 대조한다(예상 금액일 뿐 실제 청구와 별개).
export const replicateModel = styleDnaRelayModelIds.replicate["flux-2-pro"];
export const replicateApiOrigin = "https://api.replicate.com";
export const replicatePriceTable = "replicate-flux-2-pro-2026-12-10";
export const replicateOutput = { width: 1024, height: 1024, size: "1024x1024" } as const;
const maxImageBytes = 16 * 1024 ** 2;
const predictionId = z.string().regex(/^[a-z0-9]{1,64}$/);
const prediction = z.object({
  id: predictionId,
  status: z.enum(["starting", "processing", "succeeded", "failed", "canceled"]),
  output: z.unknown().optional(),
  error: z.unknown().optional(),
});

type Dimensions = { width: number; height: number };

/** Replicate 경로 예상 금액(정수 USD micros). 실제 청구와 별개다. */
export function replicateEstimate(reference?: Dimensions): StyleDnaGenerationEstimate {
  return { ...fluxEstimate(reference), priceTable: replicatePriceTable };
}

function deliveryUrl(raw: unknown) {
  const value = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (typeof value !== "string" || value.length > 4096 || /[\\\s]/.test(value)) throw new FluxGenerationError("invalid_model_response", true);
  const url = new URL(value);
  const allowed = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*replicate\.delivery$/.test(url.hostname);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || !allowed || url.pathname === "/") {
    throw new FluxGenerationError("invalid_model_response", true);
  }
  return url;
}

export function createReplicateAdapter(send: typeof fetch, options: { deadlineMs?: number; pollDelayMs?: number } = {}) {
  const deadlineMs = Math.min(40_000, Math.max(1, options.deadlineMs ?? 40_000));
  const pollDelayMs = Math.max(1, options.pollDelayMs ?? 500);
  return { async generate({ apiKey, prompt, reference, outerSignal }: {
    apiKey: string; prompt: string; reference?: Buffer; outerSignal?: AbortSignal;
  }) {
    if (outerSignal?.aborted || !/^[A-Za-z0-9._~+/-]{1,1024}=*$/.test(apiKey) || (reference && reference.length > maxImageBytes)) {
      throw new FluxGenerationError("generation_not_sent", false);
    }
    const image = reference ? await referenceUri(reference) : undefined;
    const timeout = AbortSignal.timeout(deadlineMs);
    const signal = outerSignal ? AbortSignal.any([outerSignal, timeout]) : timeout;
    const fetchOptions = { signal, cache: "no-store", credentials: "omit", redirect: "error" } as const;
    const authorized = { authorization: `Bearer ${apiKey}`, accept: "application/json" };
    let received = false;
    let submitted: string | undefined;
    const cancel = (id: string) => Promise.resolve().then(() => send(`${replicateApiOrigin}/v1/predictions/${id}/cancel`, { method: "POST",
      headers: authorized, signal: AbortSignal.timeout(3_000), cache: "no-store", credentials: "omit", redirect: "error" }))
      .then(reply => { void reply.body?.cancel().catch(() => {}); }, () => {});
    try {
      const input = { prompt, aspect_ratio: "custom", width: replicateOutput.width, height: replicateOutput.height, output_format: "png",
        safety_tolerance: 2, ...(image && { input_images: [image] }) };
      const response = await send(`${replicateApiOrigin}/v1/models/${replicateModel}/predictions`, { ...fetchOptions, method: "POST",
        headers: { ...authorized, "content-type": "application/json", "cancel-after": "45s" }, body: JSON.stringify({ input }) });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 429) throw new FluxGenerationError("provider_busy", false);
        if (response.status === 402) throw new FluxGenerationError("provider_credit_exhausted", false);
        if ([400, 401, 403, 404, 422].includes(response.status)) throw new FluxGenerationError("provider_rejected", false);
        throw new FluxGenerationError("generation_submission_unknown", true);
      }
      received = true;
      let state = prediction.parse(await providerJson(response, signal));
      const id = state.id;
      submitted = id;
      for (let checks = 0; state.status === "starting" || state.status === "processing"; checks++) {
        if (checks >= 80) throw new FluxGenerationError("generation_result_lost", true);
        signal.throwIfAborted();
        await wait(pollDelayMs, undefined, { signal });
        const polled = await send(`${replicateApiOrigin}/v1/predictions/${id}`, { ...fetchOptions, headers: authorized }).catch(() => undefined);
        if (!polled) continue;
        if (!polled.ok) {
          void polled.body?.cancel().catch(() => {});
          if (polled.status !== 404 && polled.status !== 429 && polled.status < 500) throw new FluxGenerationError("generation_result_lost", true);
          continue;
        }
        const next = prediction.parse(await providerJson(polled, signal));
        if (next.id !== id) throw new FluxGenerationError("invalid_model_response", true);
        state = next;
      }
      submitted = undefined; // 끝난 예측(성공·실패·취소)은 취소할 것이 없다
      if (state.status === "failed") throw new FluxGenerationError(completedFailure(state.error, undefined), false);
      // 우리가 건 Cancel-After로 끊긴 예측: 결과가 없음이 확정이다.
      if (state.status === "canceled") throw new FluxGenerationError("provider_rejected", false);
      const download = deliveryUrl(state.output);
      signal.throwIfAborted();
      // 문서: 출력 파일을 받을 때도 Authorization이 필요하다. 호스트 검사를 통과한 replicate.delivery에만 싣는다.
      const file = await send(download.href, { ...fetchOptions, headers: { authorization: `Bearer ${apiKey}`, accept: "image/png" } });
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
      if (format !== "png" || width !== replicateOutput.width || height !== replicateOutput.height || (pages ?? 1) !== 1) {
        throw new FluxGenerationError("invalid_model_response", true);
      }
      const measured = await measureStyleDnaImage(bytes, "image/png", replicateOutput.width);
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

export type ReplicateGenerator = { credentials: SeedreamCredentials; adapter: ReturnType<typeof createReplicateAdapter> };
