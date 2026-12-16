import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // AI skills are read from ai-skills/<slug>/SKILL.md at request time (lib/ai-skills.ts): ship those files.
  outputFileTracingIncludes: {
    "/ai-skills": ["./ai-skills/**/*"],
    "/ai-skills/*": ["./ai-skills/**/*"],
    "/api/ai-skills": ["./ai-skills/**/*"],
    "/api/ai-skills/*": ["./ai-skills/**/*"],
  },
  partialPrefetching: true,
  async redirects() {
    return [
      // The Titles Tracker opens on its Titles tab.
      { source: "/titles-tracker", destination: "/titles-tracker/titles", permanent: false },
      // The Schedule opens on the Don Lemon channel.
      { source: "/schedule", destination: "/schedule/don-lemon", permanent: false },
      { source: "/TitlesTracker/:path*", destination: "/titles-tracker/:path*", permanent: true },
      // Old URLs from before the tracker had its own path segment.
      ...["titles", "series", "licensors", "archived"].flatMap((tab) => [
        { source: `/${tab}`, destination: `/titles-tracker/${tab}`, permanent: true },
        { source: `/${tab}/:path*`, destination: `/titles-tracker/${tab}/:path*`, permanent: true },
      ]),
    ];
  },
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
