import type { ReactNode } from "react";
import Link from "next/link";
import { BrandLockup } from "@/components/design/brand-logo";
import { ThemeProvider } from "@/components/design/theme-provider";
import { themeFontClass, themeSeedScript } from "@/components/design/fonts";
import "@/styles/theme.css";

export const instant = false;

export default function SmsConsentLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div id="top">
      <script dangerouslySetInnerHTML={{ __html: themeSeedScript }} />
      <ThemeProvider fontClassName={themeFontClass}>
        <header className="zf-sms-consent__header">
          <div className="zf-container">
            <Link href="/" aria-label="K&M Furniture Gallery home">
              <BrandLockup priority />
            </Link>
          </div>
        </header>
        <main id="main">{children}</main>
      </ThemeProvider>
    </div>
  );
}
