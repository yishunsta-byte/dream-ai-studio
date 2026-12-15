import { randomUUID } from "node:crypto";
import { resolveServerAuth } from "@/lib/auth/resolve";
import { readLimitedText, rejectForeignWrite } from "@/lib/public-showcase/admin-publication-http";
import { contentIdentity, contentInput, contentRecord, contentUpdate } from "@/lib/generated-content/contract";
import { contentColumns, contentPageSize, contentTable, openContentStore } from "@/lib/generated-content/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

async function handle(request: Request) {
  try {
    const auth = await resolveServerAuth();
    if (auth.kind === "local") return json({ code: "AUTH_REQUIRED" }, 401);
    if (auth.kind === "denied") return json({ code: auth.code }, auth.status);
    let payload: unknown;
    if (request.method !== "GET") {
      const rejected = rejectForeignWrite(request, process.env);
      if (rejected) return rejected;
      const text = await readLimitedText(request, 16_384);
      if (text === "too-large") return json({ error: "too_large" }, 413);
      try { payload = JSON.parse(text); }
      catch { return json({ error: "invalid_input" }, 400); }
    }
    const store = await openContentStore(auth.userId);
    if (!store) return json({ error: "unavailable" }, 503);
    const table = () => store.from(contentTable);
    if (request.method === "GET") {
      const page = Number(new URL(request.url).searchParams.get("page") ?? "0");
      if (!Number.isInteger(page) || page < 0 || page > 10000) return json({ error: "invalid_input" }, 400);
      const offset = page * contentPageSize;
      const { data, error } = await table().select(contentColumns).eq("owner_id", auth.userId)
        .order("created_at", { ascending: false }).order("id").range(offset, offset + contentPageSize);
      if (error) return json({ error: "unavailable" }, 503);
      return json({ items: contentRecord.array().parse(data).slice(0, contentPageSize), more: data.length > contentPageSize });
    }
    if (request.method === "POST") {
      const parsed = contentInput.safeParse(payload);
      if (!parsed.success) return json({ error: "invalid_input" }, 400);
      const { data, error } = await table().insert(parsed.data).select(contentColumns).single();
      if (error?.code === "23505") {
        const current = await table().select(contentColumns).eq("owner_id", auth.userId).eq("id", parsed.data.id).maybeSingle();
        if (current.error) return json({ error: "unavailable" }, 503);
        const item = contentRecord.safeParse(current.data);
        if (item.success && !item.data.published && item.data.title === parsed.data.title &&
            item.data.description === parsed.data.description && item.data.kind === parsed.data.kind &&
            item.data.media_url === parsed.data.media_url) return json({ item: item.data });
        return json({ error: "conflict" }, 409);
      }
      if (error) return json({ error: "unavailable" }, 503);
      return json({ item: contentRecord.parse(data) }, 201);
    }
    if (request.method === "PATCH") {
      const parsed = contentUpdate.safeParse(payload);
      if (!parsed.success) return json({ error: "invalid_input" }, 400);
      const { id, revision } = parsed.data;
      const next = parsed.data.action === "edit"
        ? { title: parsed.data.title, description: parsed.data.description, kind: parsed.data.kind, media_url: parsed.data.media_url, published: false }
        : { published: parsed.data.action === "publish" };
      const { data, error } = await table().update({ ...next, revision: randomUUID() })
        .eq("owner_id", auth.userId).eq("id", id).eq("revision", revision)
        .select(contentColumns).maybeSingle();
      if (error) return json({ error: "unavailable" }, 503);
      return data ? json({ item: contentRecord.parse(data) }) : json({ error: "conflict" }, 409);
    }
    const parsed = contentIdentity.safeParse(payload);
    if (!parsed.success) return json({ error: "invalid_input" }, 400);
    const { data, error } = await table().delete().eq("owner_id", auth.userId).eq("id", parsed.data.id)
      .eq("revision", parsed.data.revision).eq("published", false).select("id").maybeSingle();
    if (error) return json({ error: "unavailable" }, 503);
    return data ? json({ deleted: data.id }) : json({ error: "conflict" }, 409);
  } catch { return json({ error: "unavailable" }, 503); }
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
