import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // NOTE: "output: standalone" is removed for Vercel deployment.
  // Vercel handles its own serverless output format; "standalone" is
  // only needed for self-hosted / Docker deployments.
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  allowedDevOrigins: [
    'preview-chat-77377d4a-af65-4a26-a731-42f39008f43b.space-z.ai',
  ],
  images: {
    // Maximum browser caching for optimized images (1 year). Content images
    // live on the ImageKit CDN (which already serves long-lived cache
    // headers); this makes any locally optimized/served image just as sticky.
    minimumCacheTTL: 60 * 60 * 24 * 365,
  },
  async headers() {
    // Production only — in dev, overriding Cache-Control on Next's own
    // routes breaks its revalidation behavior.
    if (process.env.NODE_ENV !== "production") return [];
    return [
      {
        // Immutable caching for next/image output — image URLs are
        // content-addressed, so a year-long cache is always safe.
        source: "/_next/image/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Same long-lived policy for any local/static image assets.
        source: "/:path*.(png|jpg|jpeg|gif|webp|svg|ico|avif)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
