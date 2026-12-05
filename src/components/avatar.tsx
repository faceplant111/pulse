"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";

const cache = new Map<string, string>();

export function useAvatarUrl(path: string | null | undefined) {
  const cached = path ? cache.get(path) ?? null : null;
  const [entry, setEntry] = useState<{ path: string; url: string } | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    const load = async () => {
      const { data } = await getSupabase().storage.from("avatars").createSignedUrl(path, 3600);
      if (!cancelled && data?.signedUrl) {
        cache.set(path, data.signedUrl);
        setEntry({ path, url: data.signedUrl });
      }
    };
    if (!cached) void load();
    const timer = window.setInterval(load, 50 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [path, cached]);

  if (entry && entry.path === path) return entry.url;
  return cached;
}

export function Avatar({
  path,
  name,
  size = 36,
  className = "",
}: {
  path?: string | null;
  name?: string | null;
  size?: number;
  className?: string;
}) {
  const url = useAvatarUrl(path);
  const initial = (name ?? "?").trim().slice(0, 1).toUpperCase();

  return (
    <span
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-panel-2 text-accent ${className}`}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <span style={{ fontSize: Math.round(size * 0.42) }} className="uppercase leading-none">
          {initial}
        </span>
      )}
    </span>
  );
}
