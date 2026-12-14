import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

// The dashboard Worker (REQ-NFR-022, ADR 0012). The Content Security Policy and the other
// security headers are set per request in src/edge.ts, because the script nonce is
// per request (ADR 0159).
const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;

// `next dev` reads the bindings of wrangler.toml through Wrangler's platform proxy.
if (process.env.NODE_ENV === "development") {
  void initOpenNextCloudflareForDev();
}
