/* global process, Buffer, Response, Request, URL */
// Test-only, loaded after managed-project-core-transport.mjs in the Next child of style-dna-scene-http.mjs: requests to the
// synthetic private bucket (STYLE_DNA_SCENE_TEST_STORAGE_ORIGIN, loopback http only) go there; everything else keeps the
// parent transport's rules (application origin and synthetic Auth only).
import { request } from "node:http";

const origin = process.env.STYLE_DNA_SCENE_TEST_STORAGE_ORIGIN;
if (origin !== undefined && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error("STYLE_DNA_SCENE_TEST_STORAGE_ORIGIN must be loopback http");
const parent = globalThis.fetch;
// Other stages of the parent suite start Next without the bucket: nothing changes for them.
if (origin) globalThis.fetch = async (input, init) => {
  const original = new Request(input, init);
  const endpoint = new URL(original.url);
  if (endpoint.origin !== origin) return parent(input, init);
  const body = original.body ? Buffer.from(await original.arrayBuffer()) : undefined;
  return new Promise((resolve, reject) => {
    const outgoing = request({ hostname: "127.0.0.1", port: endpoint.port, path: endpoint.pathname + endpoint.search, method: original.method,
      headers: Object.fromEntries(original.headers), signal: original.signal, agent: false }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.once("error", reject);
      response.once("end", () => resolve(new Response(response.statusCode === 204 ? null : Buffer.concat(chunks),
        { status: response.statusCode, headers: response.headers })));
    });
    outgoing.once("error", reject);
    outgoing.end(body);
  });
};
