import { getSupabase } from "@/lib/supabase/client";

export function track(kind: string, meta: Record<string, unknown> = {}) {
  try {
    const supabase = getSupabase();
    void supabase
      .rpc("track", { p_kind: kind, p_meta: meta })
      .then(
        () => undefined,
        () => undefined,
      );
  } catch {
    /* аналитика не должна ломать интерфейс */
  }
}
