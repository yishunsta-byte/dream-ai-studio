import { withServerTiming } from "@/lib/observability/server-timing";
import { devkitHandlers } from "@/lib/devkit/devkit-routes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withServerTiming(devkitHandlers.get);
export const PUT = devkitHandlers.put;
