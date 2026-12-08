// PULSE account: удаление аккаунта и всех связанных данных по запросу владельца.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });

const env = (key: string) => Deno.env.get(key) ?? "";

const admin = () =>
  createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

async function userFromRequest(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { apikey: env("SUPABASE_ANON_KEY"), authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user?.id ?? null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return json({ error: "method" }, 405);

  const url = new URL(request.url);
  if (!url.pathname.replace(/\/+$/, "").endsWith("/delete")) return json({ error: "not found" }, 404);

  const me = await userFromRequest(request);
  if (!me) return json({ error: "auth required" }, 401);

  const db = admin();

  await db.from("push_subscriptions").delete().eq("user_id", me);
  await db.from("queue").delete().eq("user_id", me);
  await db.from("blocks").delete().eq("blocker_id", me);
  await db.from("blocks").delete().eq("blocked_id", me);
  await db.from("reports").delete().eq("reporter_id", me);
  await db.from("messages").delete().eq("sender_id", me);
  await db.from("participants").delete().eq("user_id", me);
  await db.from("profiles").delete().eq("id", me);

  const { error } = await db.auth.admin.deleteUser(me);
  if (error) return json({ error: "auth delete failed" }, 500);

  return json({ ok: true });
});
