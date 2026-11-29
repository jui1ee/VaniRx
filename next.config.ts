import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  // `data/` holds the runtime JSON store + the committed formulary. The
  // standalone bundle does not copy non-traced files, so the Dockerfile copies
  // them in explicitly.
  outputFileTracingIncludes: {
    "/api/**/*": ["./data/**/*"],
  },
};

export default nextConfig;
