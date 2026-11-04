import type { NextConfig } from "next";

// Local use: all API calls (including audio streaming) are proxied through Next.js so the
// browser sees one origin and the Web Audio analyser can read the audio without CORS tainting.
// Hosted use (NEXT_PUBLIC_SONORA_API_URL set): the browser calls the analysis server directly
// and plays audio from its own library, so no proxy is needed.
const API = process.env.SONORA_API_URL ?? "http://127.0.0.1:8000";
const DIRECT = !!process.env.NEXT_PUBLIC_SONORA_API_URL;

const nextConfig: NextConfig = {
  // A separate build folder lets a second configuration run beside the dev server.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  // Large uploads and long Ask SONORA streams pass through the rewrite proxy.
  // The proxy buffers request bodies (10 MB default), which would truncate audio uploads.
  experimental: { proxyTimeout: 300_000, proxyClientMaxBodySize: "210mb" },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return DIRECT ? [] : [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
