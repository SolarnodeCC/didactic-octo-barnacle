// The dashboard Worker (REQ-NFR-022, ADR 0159): the edge of src/edge.ts in front of the app that
// `opennextjs-cloudflare build` writes to .open-next/. Plain JavaScript, because that output
// exists only after the build.
import openNext from "./.open-next/worker.js";
import { handle } from "./src/edge.ts";

export default {
  fetch(request, env, ctx) {
    return handle(request, env, (page) => openNext.fetch(page, env, ctx));
  },
};
