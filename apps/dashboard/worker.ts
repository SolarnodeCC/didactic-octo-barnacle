// The dashboard Worker (REQ-NFR-022, ADR 0159): the edge of src/edge.ts in front of the app that
// `opennextjs-cloudflare build` writes to .open-next/. Wrangler bundles this file; tsconfig.json
// leaves it out, because .open-next/ exists only after the build.
import openNext from "./.open-next/worker.js";
import { type EdgeEnv, handle } from "./src/edge";

export default {
  fetch(request: Request, env: EdgeEnv, ctx: unknown): Promise<Response> {
    return handle(request, env, (page) => openNext.fetch(page, env, ctx));
  },
};
