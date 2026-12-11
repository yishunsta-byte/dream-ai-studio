import type { NextConfig } from "next";
import { isAbsolute, relative, resolve } from "node:path";
const root=process.cwd(),runtime=resolve(process.env.DREAM_DATA_ROOT?.trim()||root),local=relative(root,runtime);
// T-169: exclude globs are relative to the project root. A data root inside the project gets its own entries; one
// outside the project gets none (Turbopack rejects a glob that leaves the root, and neither tracer copies files from
// outside the tracing root). scripts/verify-build.mjs checks the data root in both cases.
const inside=local!==""&&local!==".."&&!local.startsWith(`..${"/"}`)&&!local.startsWith("..\\")&&!isAbsolute(local);
const runtimePrefix=inside?local.replaceAll("\\","/").replace(/[!*?[\]{}()+@]/g,"\\$&"):"";
// P1-07 운영 이식: 오디오 바로 분석(audio-analysis POST)과 큰 파일 완료(audio-uploads/[id] POST)도 같은 고정 FFmpeg 묶음으로 미디어를 검사한다.
const analysisMedia=["./node_modules/.dream-reference-media/**/*"];
// Turbopack matches the app entry including /route. Webpack matches the normalized route.
const audioCompletionRoute = process.env.TURBOPACK
  ? "/api/admin/audio-uploads/\\[id\\]/route"
  : "/api/admin/audio-uploads/\\[id\\]!(/**)";
const styleDnaRefineRoute = "/api/admin/style-dna/\\[id\\]/refine";
// Functions with dedicated Vercel bundles need the launcher and external App
// Route dependencies in their own trace.
// Trace these entry points again when upgrading Next.js.
const nextAppRouteRuntime = [
  "./node_modules/@swc/helpers/_/_interop_require_default/package.json",
  "./node_modules/@swc/helpers/cjs/_interop_require_default.cjs",
  "./node_modules/@swc/helpers/esm/_interop_require_default.js",
  "./node_modules/@swc/helpers/package.json",
  "./node_modules/next/dist/build/adapter/setup-node-env.external.js",
  "./node_modules/next/dist/client/components/{hooks-server-context.js,static-generation-bailout.js}",
  "./node_modules/next/dist/client/lib/console.js",
  "./node_modules/next/dist/compiled/@opentelemetry/api/{index.js,package.json}",
  "./node_modules/next/dist/compiled/fast-jwt/{index.js,package.json}",
  "./node_modules/next/dist/compiled/hash.js/sha256/{256.js,package.json}",
  "./node_modules/next/dist/compiled/next-server/{app-route-turbo.runtime.prod.js,app-route.runtime.prod.js}",
  "./node_modules/next/dist/compiled/source-map/{package.json,source-map.js}",
  "./node_modules/next/dist/compiled/stacktrace-parser/{package.json,stack-trace-parser.cjs.js}",
  "./node_modules/next/dist/compiled/ws/{index.js,package.json}",
  "./node_modules/next/dist/lib/{client-and-server-references.js,constants.js,interop-default.js,is-error.js,picocolors.js,scheduler.js}",
  "./node_modules/next/dist/server/app-render/{action-async-storage-instance.js,action-async-storage.external.js,after-task-async-storage-instance.js,after-task-async-storage.external.js,async-local-storage.js,cache-signal.js,console-async-storage-instance.js,console-async-storage.external.js,dynamic-access-async-storage-instance.js,dynamic-access-async-storage.external.js,dynamic-rendering.js,staged-rendering.js,sync-io-messages.js,work-async-storage-instance.js,work-async-storage.external.js,work-unit-async-storage-instance.js,work-unit-async-storage.external.js}",
  "./node_modules/next/dist/server/app-render/module-loading/{track-module-loading.external.js,track-module-loading.instance.js}",
  "./node_modules/next/dist/server/app-render/segment-config/ensure-static.js",
  "./node_modules/next/dist/server/dev/browser-logs/file-logger.js",
  "./node_modules/next/dist/server/{dynamic-rendering-utils.js,load-manifest.external.js,node-environment-baseline.js,node-environment.js,node-polyfill-crypto.js,patch-error-inspect.js,require-hook.js,route-kind.js,runtime-reacts.external.js}",
  "./node_modules/next/dist/server/lib/{app-dir-module.js,lru-cache.js,parse-stack.js,route-cache-key.js,source-maps.js}",
  "./node_modules/next/dist/server/lib/incremental-cache/{memory-cache.external.js,shared-cache-controls.external.js,tags-manifest.external.js}",
  "./node_modules/next/dist/server/lib/router-utils/{instrumentation-globals.external.js,instrumentation-node-extensions.js}",
  "./node_modules/next/dist/server/lib/trace/{constants.js,tracer.js}",
  "./node_modules/next/dist/server/node-environment-extensions/{console-dim.external.js,console-exit.js,console-file.js,date.js,error-inspect.js,fast-set-immediate.external.js,io-utils.js,node-crypto.js,random.js,unhandled-rejection.external.js,web-crypto.js}",
  "./node_modules/next/dist/server/normalizers/built/app/app-pathname-normalizer.js",
  "./node_modules/next/dist/server/normalizers/{normalizers.js,underscore-normalizer.js,wrap-normalizer-fn.js}",
  "./node_modules/next/dist/server/response-cache/types.js",
  "./node_modules/next/dist/shared/lib/{deep-freeze.js,invariant-error.js,is-plain-object.js,is-thenable.js,promise-with-resolvers.js,segment.js,server-reference-info.js,utils.js}",
  "./node_modules/next/dist/shared/lib/i18n/normalize-locale-path.js",
  "./node_modules/next/dist/shared/lib/page-path/{ensure-leading-slash.js,normalize-page-path.js}",
  "./node_modules/next/dist/shared/lib/router/utils/{app-paths.js,index.js,interception-routes.js,is-dynamic.js,parse-loader-tree.js,sorted-routes.js}",
  "./node_modules/next/package.json",
];
const referenceAnalysisRuntime = [...analysisMedia, ...nextAppRouteRuntime];
// The approved Markdown root is resolved at runtime. Turbopack also traces the
// repository's render sources for that filesystem read. Keep them out of these functions.
const devDocsTraceExcludes = ["./render/**/*"];
// BACKEND-SHORTS-SETTINGS-500-1204: 운영에서 쇼츠 API 7개가 함수 실행 없이 /500이었다. 각자 다른 실행 시간
// (120·40·35초)으로 따로 묶이는데 그 묶음에 Next 시작 런타임을 추적한 경로가 없었다. 다른 관리자 분석 경로와 같이 넣는다.
const shortsRoutes = ["shorts-analysis", "shorts-bgm-prompt", "shorts-ideas", "shorts-metadata-analysis", "shorts-scene-prompt",
  "shorts-script", "shorts-search"].map(name => `/api/admin/${name}`);
const shortsRuntimeIncludes = Object.fromEntries(shortsRoutes.flatMap(route => [[route, nextAppRouteRuntime], [`${route}/route`, nextAppRouteRuntime]]));
// BACKEND-ROUTE-RUNTIME-TRACE-ALL-1204: 같은 실행 시간 묶음의 다른 함수에 기대던 경로도 자기 추적에 런타임을 싣는다.
// maxDuration을 선언한 모든 App Route가 Next 시작 런타임을 갖는지는 tests/t169-build-tracing.test.ts가 확인한다.
// DEVKIT-ADMIN: 배포키트 확인·백업·복원(maxDuration 300)도 자기 추적에 런타임을 싣는다.
const devkitLongRoutes = ["check", "backup", "restore"].map(name => `/api/admin/devkit/sites/\\[kit\\]/${name}`);
const sharedRuntimeRoutes = ["/api/admin/music-semantic", "/api/admin/audio-uploads/\\[id\\]/chunks", "/api/admin/style-dna/\\[id\\]/test-image",
  ...devkitLongRoutes];
const sharedRuntimeIncludes = Object.fromEntries(sharedRuntimeRoutes.flatMap(route => [[route, nextAppRouteRuntime], [`${route}/route`, nextAppRouteRuntime]]));
const config:NextConfig={reactStrictMode:true,poweredByHeader:false,
async rewrites() {
  return { beforeFiles: [
    { source: "/media/public/:slug/:generation/play.:ext(mp4|webm|mp3|m4a)", destination: "/api/publication-playback" },
    { source: "/admin/dev-docs", destination: "/admin?devDocsTab=overview" },
    { source: "/admin/dev-docs/:devDocsTab", destination: "/admin?devDocsTab=:devDocsTab" },
    { source: "/api/admin/dev-docs/:devDocsProject", destination: "/api/admin/render-queue?devDocsProject=:devDocsProject" },
    { source: "/api/admin/dev-docs/:devDocsProject/:devDocsResource/:devDocsId",
      destination: "/api/admin/render-queue?devDocsProject=:devDocsProject&devDocsResource=:devDocsResource&devDocsId=:devDocsId" },
    // Use the existing POST-only 55-second function for scene candidate registration.
    { source: "/api/admin/style-dna/:id/tests/:testId/scene-candidate",
      destination: "/api/admin/style-dna/:id/refine?sceneCandidateTestId=:testId" },
  ], afterFiles: [], fallback: [] };
},
images:{localPatterns:[{pathname:"/showcase/t240/**",search:""}]},
outputFileTracingIncludes:{
  "/api/admin/reference-analysis": referenceAnalysisRuntime,
  "/api/admin/reference-analysis/route": referenceAnalysisRuntime,
  "/api/admin/analysis-credentials": nextAppRouteRuntime,
  "/api/admin/analysis-credentials/route": nextAppRouteRuntime,
  "/api/admin/analysis-credentials/test": nextAppRouteRuntime,
  "/api/admin/analysis-credentials/test/route": nextAppRouteRuntime,
  "/api/admin/audio-analysis": referenceAnalysisRuntime,
  "/api/admin/audio-analysis/route": nextAppRouteRuntime,
  [audioCompletionRoute]: referenceAnalysisRuntime,
  "/api/admin/style-dna": nextAppRouteRuntime,
  "/api/admin/style-dna/route": nextAppRouteRuntime,
  [styleDnaRefineRoute]: nextAppRouteRuntime,
  [`${styleDnaRefineRoute}/route`]: nextAppRouteRuntime,
  ...shortsRuntimeIncludes,
  ...sharedRuntimeIncludes,
},outputFileTracingExcludes:{
  "/admin": devDocsTraceExcludes,
  "/api/admin/render-queue": devDocsTraceExcludes,
  "/*":["./data/**/*","./storage/**/*","./backups/**/*","./tmp/**/*","./.tools/**/*","./.env*",...(runtimePrefix?[...["data","storage","backups","tmp",".tools"].map(name=>`${runtimePrefix}/${name}/**/*`),`${runtimePrefix}/.env*`]:[])],
}};
export default config;
