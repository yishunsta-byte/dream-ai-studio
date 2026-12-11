import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  generationChoiceKey, generationChoiceLabel, generationText, readGeneration, styleDnaGenerationChoices, testRequest,
} from "@/components/admin/style-dna-client";

// FRONT-FAL-RELAY-CHOICE-1212: 이미지 분석기 결과 테스트의 fal·Replicate 중계 줄(서버 0edb5b7a 계약). 서버 응답은 합성 값만 쓴다. 실제 공급자 호출 0.
const estimate = (none: number, one: number, table: string) => ({ priceTable: table, currency: "USD", unit: "micros", withoutReference: none, withReference: one });
const direct = {
  id: "flux-2-pro", label: "FLUX.2 pro", vendor: "Black Forest Labs", provider: "bfl", modelId: "flux-2-pro", size: "1024x1024", aspectRatio: "1:1",
  credentialVersion: 2, estimate: estimate(30_000, 45_000, "bfl-flux-2-pro-2026-11"),
};
const falSeedream = {
  id: "seedream-5.5", label: "Seedream 5.5", vendor: "ByteDance", provider: "fal", route: "fal", modelId: "bytedance/seedream/v5.5/text-to-image",
  size: "1024x1024", aspectRatio: "1:1", credentialVersion: 1, estimate: estimate(35_000, 35_000, "fal-seedream-v5.5-2026-12-10"),
};
const falFlux = { ...falSeedream, id: "flux-2-pro", label: "FLUX.2 pro", vendor: "Black Forest Labs", modelId: "fal-ai/flux-2-pro",
  estimate: estimate(30_000, 45_000, "fal-flux-2-pro-2026-12-10") };
const replicateFlux = { ...falFlux, provider: "replicate", route: "replicate", modelId: "black-forest-labs/flux-2-pro", credentialVersion: 3,
  estimate: estimate(31_000, 46_000, "replicate-flux-2-pro-2026-12-10") };
const png = { sha256: "b".repeat(64), width: 1024, height: 1024, byteLength: 2_000_000 };
const generation = (provider: string, modelId: string) => ({
  provider, modelId, size: "1024x1024", png, usage: { generatedImages: 1 }, billing: "unconfirmed",
  estimate: { priceTable: "fal-flux-2-pro-2026-12-10", currency: "USD", unit: "micros", referenceCount: 0, outputMicros: 30_000, referenceMicros: 0, totalMicros: 30_000 },
});

describe("중계 줄 받기", () => {
  it("같은 FLUX.2 pro라도 직접·fal·Replicate를 따로 받고, 고르는 값과 이름을 경로로 구분한다", () => {
    const choices = styleDnaGenerationChoices({ generationModels: [direct, falSeedream, falFlux, replicateFlux] });
    expect(choices.map(generationChoiceKey)).toEqual(["flux-2-pro", "seedream-5.5@fal", "flux-2-pro@fal", "flux-2-pro@replicate"]);
    expect(choices.map(generationChoiceLabel)).toEqual([
      "FLUX.2 pro(Black Forest Labs)", "Seedream 5.5 · fal.ai 경유", "FLUX.2 pro · fal.ai 경유", "FLUX.2 pro · Replicate 경유",
    ]);
    expect(choices[3]).toMatchObject({ provider: "replicate", route: "replicate", modelId: "black-forest-labs/flux-2-pro", credentialVersion: 3,
      estimate: { withoutReference: 31_000, withReference: 46_000 } });
    expect("route" in choices[0]).toBe(false);
  });

  it("경로와 공급자가 어긋나거나, 경로가 지원하지 않는 모델이거나, 모양이 틀린 중계 줄은 그 줄만 버린다", () => {
    for (const bad of [
      { ...falFlux, provider: "bfl" },
      { ...falFlux, route: "kling", provider: "kling" },
      { ...replicateFlux, id: "seedream-5.5", label: "Seedream 5.5", vendor: "ByteDance" }, // Replicate에 Seedream 없음
      { ...falFlux, modelId: "https://queue.fal.run/fal-ai/flux-2-pro" },
      { ...falFlux, modelId: "fal-ai flux" },
      { ...falFlux, modelId: "fal-ai/flux-2-pro-ultra" }, // 모양은 맞아도 공용 계약 값과 다르면 버린다
      { ...replicateFlux, modelId: "fal-ai/flux-2-pro" }, // 다른 경로의 모델 ID
      { ...falFlux, size: "2048x2048" },
      { ...falFlux, credentialVersion: 0 },
      { ...falFlux, route: undefined }, // route 없이 provider fal이면 직접 연결 계약과 달라 버린다
      { ...direct, route: "fal" }, // route가 있으면 provider도 같아야 한다
    ]) expect(styleDnaGenerationChoices({ generationModels: [direct, bad] }).map(generationChoiceKey)).toEqual(["flux-2-pro"]);
    // 같은 경로·모델 줄이 두 번 오면 첫 줄만
    expect(styleDnaGenerationChoices({ generationModels: [falFlux, { ...falFlux, credentialVersion: 9 }] }).map(item => item.credentialVersion)).toEqual([1]);
  });
});

describe("요청과 결과 출처", () => {
  it("중계 줄을 고르면 모델 id와 경로·그 공급자 키 버전·보여 준 금액을 보낸다", () => {
    const body = JSON.parse(testRequest({ revision: 2, model: "flux-2-pro", subject: "고양이", attachImage: false, expectedCostMicros: 31_000, route: "replicate" },
      { requestId: "11111111-1111-4111-8111-111111111111", credentialVersion: 3 }));
    expect(body).toMatchObject({ model: "flux-2-pro", route: "replicate", credentialVersion: 3, expectedCostMicros: 31_000 });
    const plain = JSON.parse(testRequest({ revision: 2, model: "flux-2-pro", subject: "고양이", attachImage: false, expectedCostMicros: 30_000 },
      { requestId: "11111111-1111-4111-8111-111111111111", credentialVersion: 2 }));
    expect("route" in plain).toBe(false);
  });

  it("중계 결과 출처를 읽어 공급자와 모델 ID를 적고, 경로가 지원하지 않는 모델 출처는 읽지 않는다", () => {
    expect(readGeneration(generation("fal", "fal-ai/flux-2-pro"), "flux-2-pro")).toMatchObject({ provider: "fal", modelId: "fal-ai/flux-2-pro" });
    expect(generationText({ model: "flux-2-pro", generation: generation("replicate", "black-forest-labs/flux-2-pro") }))
      .toBe("AI 생성 출처 Replicate · black-forest-labs/flux-2-pro · 1024×1024 · 예상 $0.030(참조 없음) · 실제 청구 미확정");
    expect(readGeneration(generation("replicate", "black-forest-labs/flux-2-pro"), "seedream-5.5")).toBeNull();
    expect(readGeneration(generation("fal", "fal-ai/flux-2-pro"))).toBeNull(); // 모델을 모르면 중계 출처를 단정하지 않는다
    expect(readGeneration(generation("fal", "../secret"), "flux-2-pro")).toBeNull();
    expect(readGeneration(generation("fal", "fal-ai/flux-2-pro-ultra"), "flux-2-pro")).toBeNull();
    expect(readGeneration(generation("fal", "bytedance/seedream/v5.5/text-to-image"), "seedream-5.5")).toMatchObject({ provider: "fal" });
    // 직접 연결 출처는 예전처럼 계약 값과 같아야 한다
    expect(readGeneration(generation("bfl", "flux-2-pro"), "flux-2-pro")).toMatchObject({ provider: "bfl" });
    expect(readGeneration(generation("bfl", "fal-ai/flux-2-pro"), "flux-2-pro")).toBeNull();
  });
});

describe("분석기 화면 연결(정적)", () => {
  const source = readFileSync("components/admin/admin-style-dna-workflow.tsx", "utf8");
  it("고르는 칸은 '모델@경로' 값으로, 요청은 모델 id와 경로로, 금액 재확인은 고른 값 기준으로 한다", () => {
    expect(source).toContain("models={testModels} model={activeKey}");
    expect(source).toContain("const activeModel = (generation ? generation.id : activeKey) as Model;");
    expect(source).toContain("...(generation && \"route\" in generation && generation.route && { route: generation.route })");
    expect(source).toContain("estimateOverride.model === activeKey");
    expect(source).toContain("setEstimateOverride({ model: sent.key,");
  });
});
