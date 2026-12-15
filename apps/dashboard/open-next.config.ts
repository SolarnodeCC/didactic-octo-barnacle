import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental cache: every page is rendered per request, because each response carries its
// own script nonce (ADR 0159). `next build` directly, because the package's own `build` script
// is this adapter build.
export default {
  ...defineCloudflareConfig(),
  buildCommand: "next build",
};
