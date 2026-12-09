"use client";

import { themeFontClass } from "@/components/design/fonts";
import { ThemeProvider } from "@/components/design/theme-provider";
import { StoreErrorPanel } from "@/components/storefront/store-error-panel";
import "@/styles/theme.css";

export default function GlobalError({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return (
    <html lang="en-US">
      <body>
        <ThemeProvider fontClassName={themeFontClass}>
          <StoreErrorPanel onRetry={retry} />
        </ThemeProvider>
      </body>
    </html>
  );
}
