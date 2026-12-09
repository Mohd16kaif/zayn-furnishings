import type { ReactNode } from "react";
import type { PublicStoreSettings } from "@zayn/shared";
import { AnnouncementBar } from "@/components/design/announcement-bar";
import { CartProvider } from "@/components/design/cart-provider";
import { CustomerProvider } from "@/components/design/customer-provider";
import { SiteFooter } from "@/components/design/site-footer";
import { SiteHeader } from "@/components/design/site-header";
import {
  motionFallbackScript,
  themeFontClass,
  themeSeedScript,
} from "@/components/design/fonts";
import { ScrollProgress } from "@/components/motion/scroll-progress";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { ThemeProvider } from "@/components/design/theme-provider";
import {
  StagingBanner,
  StorePreviewBanner,
} from "@/components/design/site-mode-banners";
import { IS_STAGING } from "@/lib/appEnv";
import type { SessionCustomer } from "@/lib/customer";

const NOSCRIPT_REVEAL_CSS =
  ".zf [data-reveal], .zf [data-reveal-item], .zf [data-text-reveal], .zf [data-text-reveal] span { opacity: 1 !important; transform: none !important; } .zf [data-parallax] { transform: none !important; }";

export function StoreShell({
  children,
  settings,
  customer,
  closedPreview = false,
}: {
  children: ReactNode;
  settings: PublicStoreSettings;
  customer: SessionCustomer | null;
  closedPreview?: boolean;
}) {
  return (
    <div id="top">
      <script dangerouslySetInnerHTML={{ __html: themeSeedScript }} />
      <script dangerouslySetInnerHTML={{ __html: motionFallbackScript }} />
      <CartProvider>
        <CustomerProvider initialCustomer={customer}>
          <ThemeProvider fontClassName={themeFontClass}>
            <noscript>
              <style>{NOSCRIPT_REVEAL_CSS}</style>
            </noscript>
            <SmoothScroll />
            <ScrollProgress />
            <a className="zf-skip" href="#main">
              Skip to content
            </a>

            {IS_STAGING ? <StagingBanner /> : null}
            {closedPreview ? <StorePreviewBanner /> : null}
            <AnnouncementBar announcement={settings.announcement} />
            <SiteHeader />

            <main id="main">{children}</main>

            <SiteFooter />
          </ThemeProvider>
        </CustomerProvider>
      </CartProvider>
    </div>
  );
}
