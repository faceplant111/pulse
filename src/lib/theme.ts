export const ACCENTS = {
  blue: { label: "Холодный синий", base: "#8eb6ff", hover: "#a8c6ff", dim: "#6d92cf", wash: "#172234" },
  ice: { label: "Лёд", base: "#8fd8ff", hover: "#aae4ff", dim: "#69a8cc", wash: "#122430" },
  mint: { label: "Мята", base: "#8ee6c7", hover: "#a8f0d6", dim: "#63b39a", wash: "#12241f" },
  sand: { label: "Песок", base: "#f0c48a", hover: "#f7d5a6", dim: "#c39a67", wash: "#241d12" },
  rose: { label: "Роза", base: "#f2a6b8", hover: "#f8bccb", dim: "#c47f90", wash: "#241419" },
} as const;

export type AccentKey = keyof typeof ACCENTS;

export type ChatBackground = {
  label: string;
  plus: boolean;
  css: string;
  preview: string;
  pattern?: "stars" | "grid" | "noise";
};

export const CHAT_BACKGROUNDS: Record<string, ChatBackground> = {
  default: {
    label: "Тёмный",
    plus: false,
    css: "radial-gradient(700px 380px at 100% -10%, rgba(142,182,255,0.06), transparent 60%), #07090d",
    preview: "#07090d",
  },
  aurora: {
    label: "Северное сияние",
    plus: true,
    css: "radial-gradient(900px 520px at 8% -8%, rgba(61,126,255,0.42), transparent 62%), radial-gradient(720px 460px at 96% 104%, rgba(52,208,176,0.30), transparent 64%), radial-gradient(520px 360px at 50% 40%, rgba(120,90,255,0.10), transparent 70%), #05080e",
    preview: "radial-gradient(120px 90px at 15% 0%, rgba(61,126,255,0.85), transparent 75%), radial-gradient(110px 90px at 95% 100%, rgba(52,208,176,0.7), transparent 72%), #060a12",
  },
  nebula: {
    label: "Космос",
    plus: true,
    css: "radial-gradient(760px 520px at 78% -6%, rgba(96,140,255,0.34), transparent 62%), radial-gradient(620px 460px at 6% 92%, rgba(232,120,170,0.16), transparent 66%), radial-gradient(420px 300px at 40% 60%, rgba(64,220,230,0.12), transparent 70%), #04060c",
    preview: "radial-gradient(120px 90px at 80% 0%, rgba(96,140,255,0.8), transparent 74%), radial-gradient(110px 90px at 5% 100%, rgba(232,120,170,0.5), transparent 70%), #05070f",
    pattern: "stars",
  },
  sunset: {
    label: "Закат",
    plus: true,
    css: "radial-gradient(820px 460px at 84% -12%, rgba(255,138,92,0.34), transparent 62%), radial-gradient(640px 420px at 10% 96%, rgba(242,166,184,0.20), transparent 64%), linear-gradient(180deg, #191017 0%, #07090d 66%)",
    preview: "radial-gradient(130px 90px at 85% 0%, rgba(255,138,92,0.85), transparent 74%), radial-gradient(120px 90px at 0% 100%, rgba(242,166,184,0.55), transparent 72%), #17100f",
  },
  emerald: {
    label: "Изумруд",
    plus: true,
    css: "radial-gradient(780px 480px at 6% -10%, rgba(52,208,176,0.30), transparent 62%), radial-gradient(620px 420px at 94% 100%, rgba(40,150,210,0.24), transparent 64%), #050a0b",
    preview: "radial-gradient(130px 95px at 10% 0%, rgba(52,208,176,0.75), transparent 74%), radial-gradient(120px 90px at 95% 100%, rgba(40,150,210,0.55), transparent 72%), #06100f",
  },
  graphite: {
    label: "Графит",
    plus: true,
    css: "linear-gradient(168deg, #141c26 0%, #07090d 48%, #0e1620 100%)",
    preview: "linear-gradient(160deg, #1b2735 0%, #0a1017 55%, #121b24 100%)",
    pattern: "grid",
  },
  noir: {
    label: "Нуар",
    plus: true,
    css: "radial-gradient(560px 380px at 50% 42%, rgba(255,255,255,0.07), transparent 72%), radial-gradient(900px 600px at 50% 50%, rgba(0,0,0,0.85), transparent 55%), #04060a",
    preview: "radial-gradient(100px 80px at 50% 40%, rgba(255,255,255,0.14), transparent 75%), #030508",
    pattern: "noise",
  },
};

export type ChatBackgroundKey = keyof typeof CHAT_BACKGROUNDS;

export function applyAccent(key: string | null | undefined) {
  const accent = ACCENTS[(key ?? "blue") as AccentKey] ?? ACCENTS.blue;
  const root = document.documentElement;
  root.style.setProperty("--accent", accent.base);
  root.style.setProperty("--accent-hover", accent.hover);
  root.style.setProperty("--accent-dim", accent.dim);
  root.style.setProperty("--accent-wash", accent.wash);
}
