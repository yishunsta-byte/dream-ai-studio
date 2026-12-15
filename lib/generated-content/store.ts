import "server-only";

import { createClient } from "@supabase/supabase-js";
import { supabasePublicConfig } from "@/lib/auth/config";
import { createSupabaseServer } from "@/lib/auth/server";
import { contentRecord } from "./contract";

export const contentTable = "generated_contents";
export const contentColumns = "id,revision,title,description,kind,media_url,published";
export const contentPageSize = 24;

export async function openContentStore(owner: string) {
  const session = await createSupabaseServer();
  if (!session) return null;
  const { data, error } = await session.auth.getUser();
  return !error && data.user?.id.toLowerCase() === owner ? session : null;
}

export async function readPublishedContents(page: number) {
  try {
    const config = supabasePublicConfig();
    if (!config) return null;
    const client = createClient(config.url, config.anonKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) }) },
    });
    const offset = page * contentPageSize;
    const { data, error } = await client.from(contentTable).select(contentColumns).eq("published", true)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + contentPageSize);
    if (error) return null;
    return contentRecord.array().parse(data).filter((item) => item.published);
  } catch { return null; }
}
