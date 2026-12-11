import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { createFalAdapter } = await import("@/lib/reference-analysis/style-dna-fal-provider");
const { createReplicateAdapter } = await import("@/lib/reference-analysis/style-dna-replicate-provider");

const id = "audit123";
const cases = [
  { name: "fal", accepted: { request_id: id }, method: "PUT",
    url: "https://queue.fal.run/bytedance/seedream/requests/audit123/cancel",
    generate: (send: typeof fetch) => createFalAdapter(send, { pollDelayMs: 1 })
      .generate({ model: "seedream-5.5", apiKey: "fixture:key", prompt: "A blue chair" }) },
  { name: "Replicate", accepted: { id, status: "starting" }, method: "POST",
    url: "https://api.replicate.com/v1/predictions/audit123/cancel",
    generate: (send: typeof fetch) => createReplicateAdapter(send, { pollDelayMs: 1 })
      .generate({ apiKey: "fixture-key", prompt: "A blue chair" }) },
];

it.each(cases)("$name sends one cancel on a terminal status lookup failure, preserving the original error if cancel fails", async ({ accepted, method, url, generate }) => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(accepted))
    .mockResolvedValueOnce(new Response(null, { status: 403 })).mockRejectedValueOnce(new Error("Synthetic cancel failure"));
  await expect(generate(send)).rejects.toMatchObject({ code: "generation_result_lost", keepPending: true });
  expect(send).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[2]).toEqual([url, expect.objectContaining({ method, signal: expect.any(AbortSignal) })]);
});

it.each(cases)("$name asks to cancel after an unreadable poll response while a known job may still be active", async ({ accepted, method, url, generate }) => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(accepted))
    .mockResolvedValueOnce(Response.json({ status: "unrecognized" })).mockResolvedValueOnce(new Response(null, { status: 202 }));
  await expect(generate(send)).rejects.toMatchObject({ code: "invalid_model_response", keepPending: true });
  expect(send.mock.calls[2]).toEqual([url, expect.objectContaining({ method })]);
  expect(send).toHaveBeenCalledTimes(3);
});

it.each(cases)("$name leaves a completed job alone when its result is unavailable", async ({ accepted, name, generate }) => {
  const responses = name === "fal"
    ? [Response.json(accepted), Response.json({ status: "COMPLETED" }), new Response(null, { status: 503 })]
    : [Response.json({ id, status: "succeeded", output: "https://replicate.delivery/audit.png" }),
      new Response(null, { status: 410 })];
  const send = vi.fn<typeof fetch>();
  for (const response of responses) send.mockResolvedValueOnce(response);
  await expect(generate(send)).rejects.toMatchObject({ code: "generation_result_lost", keepPending: true });
  expect(send).toHaveBeenCalledTimes(responses.length);
  expect(send.mock.calls.some(([url]) => String(url).endsWith("/cancel"))).toBe(false);
});
