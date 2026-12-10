import { devkitHandlers } from "@/lib/devkit/devkit-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 키트 DB 표를 쪽 단위로 읽고 쓰므로 함수 한도 안에서 충분히 기다린다.
export const maxDuration = 300;

export const POST = devkitHandlers.restore;
