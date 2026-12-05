import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PULSE вЂ” Р°РЅРѕРЅРёРјРЅС‹Р№ С‡Р°С‚",
    short_name: "PULSE",
    description: "РЎРѕР±РµСЃРµРґРЅРёРє Р·Р° РјРёРЅСѓС‚Сѓ: СЃРІРѕР±РѕРґРЅС‹Р№ РїРѕРёСЃРє РёР»Рё С‚РµРјР° РїРѕ РёРЅС‚РµСЂРµСЃСѓ.",
    start_url: `${base}/`,
    display: "standalone",
    background_color: "#07090d",
    theme_color: "#07090d",
    lang: "ru",
    icons: [
      { src: `${base}/icon-192.png`, sizes: "192x192", type: "image/png" },
      { src: `${base}/icon.png`, sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}

