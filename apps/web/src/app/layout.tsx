import type { Metadata, Viewport } from "next";
import { cacheLife, cacheTag } from "next/cache";
import { BRAND } from "@/config/brand";
import { IS_STAGING } from "@/lib/appEnv";
import {
  SITE_NAME,
  SITE_URL,
  TITLE_TEMPLATE,
} from "@/lib/pageMetadata";
import { getSettings, PUBLIC_SETTINGS_TAG } from "@/lib/publicApi";
import { introSeedScript } from "@/components/design/intro-overlay";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF7F2" },
    { media: "(prefers-color-scheme: dark)", color: "#2A1D14" },
  ],
};

export async function generateMetadata(): Promise<Metadata> {
  "use cache";
  cacheLife("minutes");
  cacheTag(PUBLIC_SETTINGS_TAG);

  const { data: settings } = await getSettings();
  const privateSite = IS_STAGING || !settings.store_open;
  const comingSoon = !settings.store_open;
  const title = comingSoon
    ? `${settings.store_name} | Coming soon`
    : SITE_NAME;
  const description = comingSoon
    ? `${settings.store_name} is preparing to open. Please check back soon.`
    : null;

  const ogImage = {
    url: "/brand/og-image.png",
    width: 1200,
    height: 630,
    alt: BRAND.name,
  };

  return {
    metadataBase: SITE_URL,
    title: comingSoon
      ? { absolute: title }
      : {
          default: SITE_NAME,
          template: TITLE_TEMPLATE,
        },
    description: description ?? BRAND.defaultDescription,
    appleWebApp: {
      title: BRAND.name,
    },
    openGraph: {
      siteName: SITE_NAME,
      type: "website" as const,
      images: [ogImage],
      ...(description ? { title, description } : {}),
    },
    twitter: {
      card: "summary_large_image" as const,
      images: [ogImage.url],
      ...(description ? { title, description } : {}),
    },
    ...(description ? { alternates: { canonical: "/" } } : {}),
    ...(privateSite
      ? {
          robots: {
            index: false,
            follow: false,
            googleBot: {
              index: false,
              follow: false,
            },
          },
        }
      : {}),
  };
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-US" suppressHydrationWarning data-scroll-behavior="smooth">
      <body>
        <script dangerouslySetInnerHTML={{ __html: introSeedScript }} />
        {children}
      </body>
    </html>
  );
}
