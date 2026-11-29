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
// The Vercel launcher loads Next's error inspector before this route starts.
const nextErrorInspectorRuntime = [
  "./node_modules/next/dist/server/app-render/work-unit-async-storage.external.js",
  "./node_modules/next/dist/server/app-render/work-unit-async-storage-instance.js",
  "./node_modules/next/dist/server/app-render/async-local-storage.js",
  "./node_modules/next/dist/shared/lib/invariant-error.js",
];
const routeIncludes = {
  "/api/admin/reference-analysis": analysisMedia,
  "/api/admin/audio-analysis": analysisMedia,
  [audioCompletionRoute]: analysisMedia,
  "/api/admin/style-dna": nextErrorInspectorRuntime,
  "/api/admin/style-dna/route": nextErrorInspectorRuntime,
};
// The approved Markdown root is resolved at runtime. Turbopack also traces the
// repository's render sources for that filesystem read. Keep them out of these functions.
const devDocsTraceExcludes = ["./render/**/*"];
const config:NextConfig={reactStrictMode:true,poweredByHeader:false,
async rewrites() {
  return { beforeFiles: [
    { source: "/media/public/:slug/:generation/play.:ext(mp4|webm|mp3|m4a)", destination: "/api/publication-playback" },
    { source: "/admin/dev-docs", destination: "/admin?devDocsTab=overview" },
    { source: "/admin/dev-docs/:devDocsTab", destination: "/admin?devDocsTab=:devDocsTab" },
    { source: "/api/admin/dev-docs/:devDocsProject", destination: "/api/admin/render-queue?devDocsProject=:devDocsProject" },
    { source: "/api/admin/dev-docs/:devDocsProject/:devDocsResource/:devDocsId",
      destination: "/api/admin/render-queue?devDocsProject=:devDocsProject&devDocsResource=:devDocsResource&devDocsId=:devDocsId" },
  ], afterFiles: [], fallback: [] };
},
images:{localPatterns:[{pathname:"/showcase/t240/**",search:""}]},
outputFileTracingIncludes:routeIncludes,outputFileTracingExcludes:{
  "/admin": devDocsTraceExcludes,
  "/api/admin/render-queue": devDocsTraceExcludes,
  "/*":["./data/**/*","./storage/**/*","./backups/**/*","./tmp/**/*","./.tools/**/*","./.env*",...(runtimePrefix?[...["data","storage","backups","tmp",".tools"].map(name=>`${runtimePrefix}/${name}/**/*`),`${runtimePrefix}/.env*`]:[])],
}};
export default config;
