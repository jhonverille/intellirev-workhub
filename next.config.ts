import path from "node:path";
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: false,
  turbopack: {
    // There is a stray package-lock.json in the user profile directory, and
    // without this Next picks that directory as the workspace root. Scripts
    // always run from the project root, so cwd is the right answer.
    root: path.resolve(),
  },
  images: {
    unoptimized: true,
  },
  experimental: {
    // Losing the connection must not take people out of the app. By default a
    // page is fetched again after five minutes, and if that fails the browser
    // opens its address instead, which offline is an error page. The pages hold
    // no data of their own, so keep them for a working day; one that was never
    // loaded waits for the connection.
    staleTimes: { static: 12 * 60 * 60 },
    useOffline: true,
  },
  ...(isDev
    ? {
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: [
                {
                  key: "Cross-Origin-Opener-Policy",
                  value: "unsafe-none",
                },
              ],
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;
