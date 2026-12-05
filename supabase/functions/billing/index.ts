// PULSE billing: создание ссылки на оплату и выдача Plus по вебхуку.
// Секреты задаются в Supabase → Edge Functions → Secrets:
//   LS_API_KEY, LS_STORE_ID, LS_VARIANT_MONTH, LS_VARIANT_YEAR, LS_WEBHOOK_SECRET
//   PUBLIC_SITE_URL
// Без них возвращает 501 и ничего не ломает.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type, x-signature",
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

async function setEmail(userId: string, email: string) {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) return { error: "bad email" };

  const { data: taken } = await admin()
    .from("profiles")
    .select("id")
    .eq("contact_email", clean)
    .neq("id", userId)
    .maybeSingle();
  if (taken) return { error: "email taken" };

  const { error } = await admin().auth.admin.updateUserById(userId, { email: clean, email_confirm: true });
  if (error) return { error: error.message.toLowerCase().includes("registered") ? "email taken" : "email failed" };

  const { error: profileError } = await admin()
    .from("profiles")
    .update({ contact_email: clean, login_email: clean })
    .eq("id", userId);
  if (profileError) return { error: "profile failed" };

  return { ok: true as const };
}

async function createCheckout(userId: string, period: string) {
  const apiKey = env("LS_API_KEY");
  const storeId = env("LS_STORE_ID");
  const variant = period === "year" ? env("LS_VARIANT_YEAR") : env("LS_VARIANT_MONTH");

  if (!apiKey || !storeId || !variant) return null;

  const response = await fetch("https://api.lemonsqueezy.com/v1/checkouts", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      data: {
        type: "checkouts",
        attributes: {
          checkout_data: {
            custom: { user_id: userId },
          },
          product_options: {
            redirect_url: `${env("PUBLIC_SITE_URL") || "https://pulse.local"}/`,
          },
        },
        relationships: {
          store: { data: { type: "stores", id: storeId } },
          variant: { data: { type: "variants", id: variant } },
        },
      },
    }),
  });

  if (!response.ok) return null;
  const payload = await response.json();
  return payload?.data?.attributes?.url ?? null;
}

async function verifySignature(raw: string, signature: string) {
  const secret = env("LS_WEBHOOK_SECRET");
  if (!secret) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === signature.toLowerCase();
}

async function handleWebhook(request: Request) {
  const raw = await request.text();
  const signature = request.headers.get("x-signature") ?? "";

  if (!(await verifySignature(raw, signature))) {
    return json({ error: "bad signature" }, 401);
  }

  const event = JSON.parse(raw);
  const name = event?.meta?.event_name ?? "";
  const userId = event?.meta?.custom_data?.user_id ?? null;
  const status = event?.data?.attributes?.status ?? "";

  if (!userId) return json({ ok: true, note: "no user" });

  const isSubscription = name.startsWith("subscription_");
  const active = status === "active" || status === "on_trial";

  if (isSubscription && active) {
    const renews = event?.data?.attributes?.renews_at;
    const created = event?.data?.attributes?.created_at;
    const start = renews ? new Date(renews) : new Date();
    const days = 31;
    void created;
    await admin().rpc("grant_plus", {
      p_user: userId,
      p_days: days,
      p_provider: "lemonsqueezy",
      p_external_id: `${event?.data?.id ?? ""}:${renews ?? start.toISOString()}`,
      p_amount: (event?.data?.attributes?.total ?? 0) / 100,
      p_raw: event,
    });
  }

  if (name === "subscription_cancelled" || status === "cancelled" || status === "expired") {
    await admin().rpc("revoke_plus", { p_user: userId });
  }

  return json({ ok: true });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return json({ error: "method" }, 405);

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (path.endsWith("/webhook")) return handleWebhook(request);

  if (path.endsWith("/email")) {
    const userId = await userFromRequest(request);
    if (!userId) return json({ error: "auth required" }, 401);
    let email = "";
    try {
      const body = await request.json();
      if (typeof body?.email === "string") email = body.email;
    } catch {
      /* пусто */
    }
    const result = await setEmail(userId, email);
    if ("error" in result) return json({ error: result.error }, result.error === "bad email" ? 400 : 409);
    return json({ ok: true });
  }

  if (path.endsWith("/checkout")) {
    const userId = await userFromRequest(request);
    if (!userId) return json({ error: "auth required" }, 401);

    let period = "month";
    let email = "";
    try {
      const body = await request.json();
      if (body?.period === "year") period = "year";
      if (typeof body?.email === "string") email = body.email;
    } catch {
      /* пустое тело — месяц */
    }

    if (!email) return json({ error: "email required" }, 400);
    const saved = await setEmail(userId, email);
    if ("error" in saved) return json({ error: saved.error }, saved.error === "bad email" ? 400 : 409);

    const link = await createCheckout(userId, period);
    if (!link) return json({ error: "payments not configured" }, 501);
    return json({ url: link });
  }

  return json({ error: "not found" }, 404);
});
