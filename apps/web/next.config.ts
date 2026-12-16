import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_REVISION: (process.env.COMMIT_REF ?? "local").slice(0, 7) },
  outputFileTracingRoot: path.join(__dirname, "../.."),
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/ordinary/search": ["../../packages/connectors/node_modules/@fly-ai/flyai-cli/dist/flyai-bundle.cjs"],
  },
  poweredByHeader: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  webpack(config) {
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
      ".cjs": [".cts", ".cjs"],
    };
    return config;
  },
  async rewrites() {
    if (process.env.NETLIFY || process.env.NEXT_PUBLIC_API_BASE_URL !== "/api/backend") return [];
    return [
      { source: "/api/backend/:path*", destination: "https://flight-lens-api.onrender.com/:path*" },
      { source: "/api/auth/:path*", destination: "https://flight-lens-api.onrender.com/api/auth/:path*" },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
    ];
  },
  transpilePackages: ["@flight-lens/contracts", "@flight-lens/domain"],
};

export default nextConfig;
