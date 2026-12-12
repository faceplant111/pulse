import type { Metadata, Viewport } from "next";
import { Geist_Mono, Manrope } from "next/font/google";
import "./globals.css";
import { SecurityWorker } from "@/components/security-worker";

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
  icons: {
    icon: [
      { url: `${base}/favicon-v3.ico`, sizes: "any" },
      { url: `${base}/icon-32-v3.png`, sizes: "32x32", type: "image/png" },
      { url: `${base}/icon-512-v3.png`, sizes: "512x512", type: "image/png" },
    ],
    shortcut: `${base}/favicon-v3.ico`,
    apple: `${base}/apple-icon-v3.png`,
  },

  metadataBase: new URL(new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://pulsedate.online").origin),
  title: {
    default: "pulsedate — анонимный разговор",
    template: "%s — pulsedate",
  },
  description:
    "Найди незнакомца и поговори: свободно или по теме. Без регистрации, анкеты и ленты.",
  openGraph: {
    type: "website",
    locale: "ru_RU",
    siteName: "pulsedate",
    title: "pulsedate — анонимный разговор",
    description: "Собеседник за минуту: свободный поиск или тема по интересу. Без регистрации.",
    images: [{ url: `${base}/og.png`, width: 1200, height: 630, alt: "pulsedate" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "pulsedate — анонимный разговор",
    description: "Собеседник за минуту. Без регистрации и анкеты.",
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
      <body className="min-h-full flex flex-col font-sans text-text">
        <script dangerouslySetInnerHTML={{ __html: "if(self!==top){top.location=self.location}" }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify([
              {
                "@context": "https://schema.org",
                "@type": "WebSite",
                name: "pulsedate",
                url: base || "https://pulsedate.online",
                inLanguage: "ru",
                description:
                  "Анонимный чат: свободный поиск или тема по интересу. Без регистрации и анкет.",
              },
              {
                "@context": "https://schema.org",
                "@type": "Organization",
                name: "pulsedate",
                url: base || "https://pulsedate.online",
                logo: `${base}/icon-512-v3.png`,
              },
            ]),
          }}
        />
        <SecurityWorker />
        {children}
      </body>
    </html>
  );
}

