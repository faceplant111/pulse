// PULSE push: отправляет web-push уведомление собеседнику о новом сообщении.
// Секреты: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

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

  const me = await userFromRequest(request);
  if (!me) return json({ error: "auth required" }, 401);

  let conversationId = "";
  let body = "Новое сообщение";
  try {
    const payload = await request.json();
    if (typeof payload?.conversationId === "string") conversationId = payload.conversationId;
    if (typeof payload?.body === "string" && payload.body.trim()) body = payload.body.slice(0, 140);
  } catch {
    return json({ error: "bad json" }, 400);
  }
  if (!conversationId) return json({ error: "conversation required" }, 400);

  const db = admin();

  const { data: mine } = await db
    .from("participants")
    .select("conversation_id")
    .eq("conversation_id", conversationId)
    .eq("user_id", me)
    .maybeSingle();
  if (!mine) return json({ error: "not a participant" }, 403);

  const { data: peer } = await db
    .from("participants")
    .select("user_id")
    .eq("conversation_id", conversationId)
    .neq("user_id", me)
    .maybeSingle();
  if (!peer) return json({ ok: true, sent: 0 });

  const { data: subs } = await db
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", peer.user_id);
  if (!subs || subs.length === 0) return json({ ok: true, sent: 0 });

  webpush.setVapidDetails(env("VAPID_SUBJECT") || "mailto:pulse@example.com", env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));

  const site = env("PUBLIC_SITE_URL") || "https://faceplant111.github.io/pulse/";
  const payload = JSON.stringify({ title: "PULSE", body, url: site });

  let sent = 0;
  const stale: number[] = [];

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        { TTL: 600 },
      );
      sent += 1;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) stale.push(sub.id);
    }
  }

  if (stale.length > 0) {
    await db.from("push_subscriptions").delete().in("id", stale);
  }

  return json({ ok: true, sent });
});
