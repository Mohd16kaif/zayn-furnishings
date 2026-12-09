import type { ReactNode } from "react";
import { themeFontClass, themeSeedScript } from "@/components/design/fonts";
import { ThemeProvider } from "@/components/design/theme-provider";
import { StagingBanner } from "@/components/design/site-mode-banners";
import { ComingSoon } from "@/components/storefront/coming-soon";
import { StoreShell } from "@/components/storefront/store-shell";
import { hasAdminPreviewSession } from "@/lib/adminPreview";
import { IS_STAGING } from "@/lib/appEnv";
import { getCurrentCustomer } from "@/lib/authServer";
import { getSettings } from "@/lib/publicApi";
import "@/styles/theme.css";

// The storefront shell fetches live catalog data, so navigation into this
// segment is allowed to block (opts out of instant-navigation validation).
export const instant = false;

export default async function StoreLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [customer, settingsResult] = await Promise.all([
    getCurrentCustomer(),
    getSettings(),
  ]);
  const settings = settingsResult.data;
  const closed = !settings.store_open;
  const preview = closed ? await hasAdminPreviewSession() : false;

  if (closed && !preview) {
    return (
      <div id="top">
        {IS_STAGING ? <StagingBanner /> : null}
        <script dangerouslySetInnerHTML={{ __html: themeSeedScript }} />
        <ThemeProvider fontClassName={themeFontClass}>
          <ComingSoon email={settings.email} phone={settings.phone} />
        </ThemeProvider>
      </div>
    );
  }

  return (
    <StoreShell
      settings={settings}
      customer={customer}
      closedPreview={closed && preview}
    >
      {children}
    </StoreShell>
  );
}
