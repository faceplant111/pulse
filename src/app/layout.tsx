import type { Metadata, Viewport } from "next";
import { Geist_Mono, Manrope } from "next/font/google";
import "./globals.css";

const sans = Manrope({
  subsets: ["latin", "cyrillic"],
  variable: "--font-manrope",
});

const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  metadataBase: new URL(new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://pulse-fxze8.netlify.app").origin),
  title: {
    default: "PULSE вЂ” Р°РЅРѕРЅРёРјРЅС‹Р№ СЂР°Р·РіРѕРІРѕСЂ",
    template: "%s вЂ” PULSE",
  },
  description:
    "РќР°Р№РґРё РЅРµР·РЅР°РєРѕРјС†Р° Рё РїРѕРіРѕРІРѕСЂРё: СЃРІРѕР±РѕРґРЅРѕ РёР»Рё РїРѕ С‚РµРјРµ. Р‘РµР· СЂРµРіРёСЃС‚СЂР°С†РёРё, Р°РЅРєРµС‚С‹ Рё Р»РµРЅС‚С‹.",
  openGraph: {
    type: "website",
    locale: "ru_RU",
    siteName: "PULSE",
    title: "PULSE вЂ” Р°РЅРѕРЅРёРјРЅС‹Р№ СЂР°Р·РіРѕРІРѕСЂ",
    description: "РЎРѕР±РµСЃРµРґРЅРёРє Р·Р° РјРёРЅСѓС‚Сѓ: СЃРІРѕР±РѕРґРЅС‹Р№ РїРѕРёСЃРє РёР»Рё С‚РµРјР° РїРѕ РёРЅС‚РµСЂРµСЃСѓ. Р‘РµР· СЂРµРіРёСЃС‚СЂР°С†РёРё.",
    images: [{ url: `${base}/og.png`, width: 1200, height: 630, alt: "PULSE" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "PULSE вЂ” Р°РЅРѕРЅРёРјРЅС‹Р№ СЂР°Р·РіРѕРІРѕСЂ",
    description: "РЎРѕР±РµСЃРµРґРЅРёРє Р·Р° РјРёРЅСѓС‚Сѓ. Р‘РµР· СЂРµРіРёСЃС‚СЂР°С†РёРё Рё Р°РЅРєРµС‚С‹.",
    images: [`${base}/og.png`],
  },
};

export const viewport: Viewport = {
  themeColor: "#07090d",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ru"
      className={`${sans.variable} ${mono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-sans text-text">{children}</body>
    </html>
  );
}

