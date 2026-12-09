"use client";

import { useEffect } from "react";
import { themeFontClass } from "@/components/design/fonts";
import { ThemeProvider } from "@/components/design/theme-provider";
import { StoreErrorPanel } from "@/components/storefront/store-error-panel";
import "@/styles/theme.css";

export default function Error({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <ThemeProvider fontClassName={themeFontClass}>
      <StoreErrorPanel onRetry={retry} />
    </ThemeProvider>
  );
}
