// PULSE turn: выдача ICE-серверов. Поддерживает три источника:
//  1) TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL — статические креды;
//  2) METERED_API_KEY — облако Metered (бесплатный лимит);
//  3) CF_TURN_KEY_ID + CF_TURN_API_TOKEN — Cloudflare TURN.
// Если ничего не настроено, отдаём только STUN.

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS },
  });

const env = (key: string) => Deno.env.get(key) ?? "";

const STUN: RTCIceServer[] = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
      "stun:stun.cloudflare.com:3478",
      "stun:stun.nextcloud.com:443",
    ],
  },
];

async function fromStatic(): Promise<RTCIceServer[]> {
  const urls = env("TURN_URLS").split(",").map((u) => u.trim()).filter(Boolean);
  if (!urls.length) return [];
  return [{ urls, username: env("TURN_USERNAME"), credential: env("TURN_CREDENTIAL") }];
}

async function fromMetered(): Promise<RTCIceServer[]> {
  const key = env("METERED_API_KEY");
  if (!key) return [];
  const response = await fetch(
    `https://pulse.metered.ca/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`,
    { headers: { accept: "application/json" } },
  );
  if (!response.ok) return [];
  const data = await response.json();
  if (!Array.isArray(data)) return [];
  return data
    .filter((item) => typeof item?.urls !== "undefined")
    .map((item) => ({ urls: item.urls, username: item.username, credential: item.credential }));
}

async function fromCloudflare(): Promise<RTCIceServer[]> {
  const keyId = env("CF_TURN_KEY_ID");
  const token = env("CF_TURN_API_TOKEN");
  if (!keyId || !token) return [];
  const ttl = 86400;
  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ ttl }),
    },
  );
  if (!response.ok) return [];
  const data = await response.json();
  const servers = data?.iceServers;
  if (!servers) return [];
  return Array.isArray(servers) ? servers : [servers];
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST" && request.method !== "GET") return json({ error: "method" }, 405);

  const sources = [
    { name: "cloudflare", load: fromCloudflare },
    { name: "metered", load: fromMetered },
    { name: "static", load: fromStatic },
  ];

  for (const source of sources) {
    try {
      const servers = await source.load();
      if (servers.length) {
        return json({ iceServers: [...STUN, ...servers], source: source.name });
      }
    } catch {
      /* пробуем следующий источник */
    }
  }

  return json({ iceServers: STUN, source: "stun" });
});
