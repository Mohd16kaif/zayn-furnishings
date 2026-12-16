import path from "node:path";
import type { NextConfig } from "next";
import { buildMediaImageSettings } from "./scripts/media-image-config.mjs";

const mediaImages = buildMediaImageSettings(process.env);
const standaloneOutput = process.env.NEXT_OUTPUT === "standalone";

for (const warning of mediaImages.warnings) {
  console.warn(`[next.config] ${warning}`);
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(standaloneOutput
    ? {
        output: "standalone" as const,
        outputFileTracingRoot: path.resolve(__dirname, "../.."),
      }
    : {}),
  transpilePackages: ["@zayn/shared"],
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    remotePatterns: mediaImages.remotePatterns,
    localPatterns: mediaImages.localPatterns,
    deviceSizes: [
      384,
      390,
      440,
      480,
      510,
      640,
      660,
      750,
      780,
      828,
      860,
      960,
      1080,
      1170,
      1200,
      1440,
      1920,
      2048,
    ],
    imageSizes: [
      32,
      48,
      54,
      64,
      84,
      96,
      108,
      128,
      162,
      170,
      220,
      256,
      320,
      340,
    ],
    ...(mediaImages.dangerouslyAllowLocalIP
      ? { dangerouslyAllowLocalIP: true }
      : {}),
  },
  rewrites: async () => [
    {
      source: "/media/:path*",
      destination: mediaImages.rewriteDestination,
    },
  ],
  headers: async () => [
    {
      source: "/admin",
      headers: [
        { key: "Cache-Control", value: "no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
    {
      source: "/admin/:path*",
      headers: [
        { key: "Cache-Control", value: "no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
