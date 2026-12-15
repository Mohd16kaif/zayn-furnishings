import type { Metadata } from "next";
import type { ReactNode } from "react";
import { StagingBanner } from "@/components/design/site-mode-banners";
import { BRAND } from "@/config/brand";
import { IS_STAGING } from "@/lib/appEnv";
import "./admin.css";

export const metadata: Metadata = {
  title: {
    absolute: `${BRAND.name} Admin`,
  },
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <div className="zf-admin-shell zf-nums">
      {IS_STAGING ? <StagingBanner /> : null}
      {children}
    </div>
  );
}
