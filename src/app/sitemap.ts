import type { MetadataRoute } from "next";
import { CATEGORIES } from "@/lib/catalog";

const base = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://pulsedate.online").replace(/\/$/, "");

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: `${base}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    ...CATEGORIES.map((topic) => ({
      url: `${base}/topic/${topic.id}/`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    { url: `${base}/faq/`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${base}/rules/`, lastModified: now, changeFrequency: "monthly", priority: 0.4 },
    { url: `${base}/privacy/`, lastModified: now, changeFrequency: "monthly", priority: 0.4 },
  ];
}
