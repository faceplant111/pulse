import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "pulsedate — анонимный чат",
    short_name: "pulsedate",
    description: "Собеседник за минуту: свободный поиск или тема по интересу.",
    start_url: `${base}/`,
    display: "standalone",
    background_color: "#07090d",
    theme_color: "#07090d",
    lang: "ru",
    icons: [
      { src: `${base}/icon-192-v3.png`, sizes: "192x192", type: "image/png" },
      { src: `${base}/icon-512-v3.png`, sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}

