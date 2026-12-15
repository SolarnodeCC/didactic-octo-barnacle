import { createTestDatabase } from "./sqlite-d1.js";
import { DEFAULT_AUTH_CONFIG, type AuthConfig } from "../auth/config.js";
import { countHit, isOver, type CounterStorage, type RateLimiter } from "../auth/limits.js";
import { type MailMessage } from "../auth/mail.js";
import { handleAuth } from "../auth/routes.js";
import { FakeWorkersAi, type FakeReply } from "@roi/models";
import { FakeVectorize } from "@roi/vector-store";

import { handleDataRequest, isDataPath, type DataDeps } from "../data/routes.js";
import { createSearchPort } from "../data/search-port.js";

/**
 * A test bench for the auth routes: the real migrations on SQLite in memory, a clock the test
 * moves, an in-memory limiter, a mailbox, and clients that keep their own cookies.
 */

export const SITE = "https://app.test";
export const OWNER = "owner@example.com";
export const START = Date.parse("2026-12-14T10:00:00.000Z");
/** A test signing secret: `whsec_` and the base64 of the bytes 0 to 31. */
export const WEBHOOK_SECRET = `whsec_${btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)))}`;

export type Sent = { Status: number; Body: unknown; Headers: Headers; Text: string };

export function memoryLimiter(now: () => number): RateLimiter {
  const counts = new Map<string, number>();
  const storage: CounterStorage = {
    read: (key, windowStart) => counts.get(`${key}|${windowStart}`) ?? 0,
    write: (key, windowStart, count) => {
      counts.set(`${key}|${windowStart}`, count);
    },
  };
  return {
    hit: (key, limit) => Promise.resolve(countHit(storage, key, limit, now())),
    over: (key, limit) => Promise.resolve(isOver(storage, key, limit, now())),
  };
}

export function bench(config: Partial<AuthConfig> = {}) {
  const database = createTestDatabase();
  let clock = START;
  let ids = 0;
  const mails: MailMessage[] = [];
  const logs: string[] = [];
  const deferred: Promise<unknown>[] = [];
  const vectors = new FakeVectorize();
  // Every search embeds its query once; a test replaces the replies to script failures.
  let searchAi = new FakeWorkersAi(Array.from({ length: 200 }, () => ({ Kind: "embedding" })));
  let searchOn = true;
  /** The pipeline runs the rerun route started; `runsDown` makes the start fail. */
  const startedRuns: string[] = [];
  let runsDown = false;
  const deps: DataDeps = {
    Db: database.Db,
    Config: { ...DEFAULT_AUTH_CONFIG, BootstrapAdminEmail: OWNER, ...config },
    Limiter: memoryLimiter(() => clock),
    Mailer: {
      send: (mail) => {
        mails.push(mail);
        return Promise.resolve(`email_${mails.length}`);
      },
    },
    WebhookSecret: WEBHOOK_SECRET,
    SiteOrigin: SITE,
    Now: () => clock,
    NewId: () => {
      ids += 1;
      return `id_${ids}`;
    },
    Defer: (task) => {
      deferred.push(task);
    },
    Log: (event, fields) => {
      logs.push(JSON.stringify({ Event: event, ...fields }));
    },
    Search: null,
    Runs: {
      start: (pipelineRunId) => {
        if (runsDown) return Promise.reject(new Error("the pipeline Worker is not reachable"));
        startedRuns.push(pipelineRunId);
        return Promise.resolve();
      },
    },
  };
  const searchPort = createSearchPort({
    Db: database.Db,
    Ai: {
      run: (model, inputs, options) => searchAi.run(model, inputs, options),
      get aiGatewayLogId() {
        return searchAi.aiGatewayLogId;
      },
    },
    Index: vectors,
    GatewayId: "roi-local",
    Now: () => new Date(clock),
    NewId: () => {
      ids += 1;
      return `id_${ids}`;
    },
    Sleep: () => Promise.resolve(),
  });
  deps.Search = (query) => (searchOn ? searchPort(query) : Promise.reject(new Error("off")));

  /** Runs the work the routes deferred until after their response. */
  async function flush(): Promise<void> {
    while (deferred.length > 0) {
      await Promise.all(deferred.splice(0));
    }
  }

  /** The token of the last email sent to `to`. */
  function lastToken(to: string): string {
    const mail = mails.filter((sent) => sent.To === to).at(-1);
    const token = /token=([A-Za-z0-9_-]{43})/u.exec(mail?.Text ?? "")?.[1];
    if (token === undefined) throw new Error(`no link was sent to ${to}`);
    return token;
  }

  function client(ip = "203.0.113.1") {
    const jar = new Map<string, string>();

    function store(headers: Headers): void {
      for (const cookie of headers.getSetCookie()) {
        const [pair = ""] = cookie.split(";");
        const index = pair.indexOf("=");
        const name = pair.slice(0, index);
        const value = pair.slice(index + 1);
        if (value === "" || /Max-Age=0\b/u.test(cookie)) jar.delete(name);
        else jar.set(name, value);
      }
    }

    async function send(
      method: string,
      path: string,
      body?: unknown,
      options: { Form?: boolean; Headers?: Record<string, string>; NoCsrf?: boolean } = {},
    ): Promise<Sent> {
      if (method !== "GET" && !options.NoCsrf && !jar.has("__Host-csrf")) {
        await send("GET", "/auth/csrf");
      }
      const headers = new Headers({ "CF-Connecting-IP": ip, "User-Agent": "test" });
      if (method !== "GET") {
        headers.set("Origin", SITE);
        if (!options.NoCsrf && !options.Form)
          headers.set("X-CSRF-Token", jar.get("__Host-csrf") ?? "");
      }
      if (jar.size > 0) {
        headers.set("Cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
      }
      let payload: string | undefined;
      if (body !== undefined && options.Form) {
        headers.set("Content-Type", "application/x-www-form-urlencoded");
        const fields = Object.fromEntries(
          Object.entries(body as Record<string, string>).map(([key, value]) => [key, value]),
        );
        payload = new URLSearchParams({ csrf: jar.get("__Host-csrf") ?? "", ...fields }).toString();
      } else if (body !== undefined) {
        headers.set("Content-Type", "application/json");
        payload = JSON.stringify(body);
      }
      for (const [name, value] of Object.entries(options.Headers ?? {})) headers.set(name, value);
      const request = new Request(`${SITE}${path}`, { method, headers, body: payload });
      const response = isDataPath(path)
        ? await handleDataRequest(request, deps)
        : await handleAuth(request, deps);
      store(response.headers);
      const text = await response.text();
      let parsed: unknown = null;
      if ((response.headers.get("Content-Type") ?? "").startsWith("application/json") && text) {
        parsed = JSON.parse(text);
      }
      return { Status: response.status, Body: parsed, Headers: response.headers, Text: text };
    }

    return { send, jar };
  }

  type Client = ReturnType<typeof client>;

  /** Opens a link from an email and presses Continue. */
  async function openLink(who: Client, token: string): Promise<Sent> {
    return who.send("POST", "/auth/link/continue", { Token: token });
  }

  /** The first admin, through the bootstrap address. */
  async function bootstrapAdmin(): Promise<Client> {
    const admin = client();
    await admin.send("POST", "/auth/sign-in", { Email: OWNER });
    await flush();
    await openLink(admin, lastToken(OWNER));
    const created = await admin.send("POST", "/auth/account", {
      Name: "Owner",
      TermsVersion: deps.Config.TermsVersion,
    });
    if (created.Status !== 201) throw new Error(`bootstrap failed: ${created.Text}`);
    return admin;
  }

  /** Invites `email` as `role` and creates that account in a new client. */
  async function addUser(admin: Client, email: string, role: string, ip?: string): Promise<Client> {
    const invited = await admin.send("POST", "/admin/invitations", { Email: email, Role: role });
    if (invited.Status !== 201) throw new Error(`invitation failed: ${invited.Text}`);
    await flush();
    const user = client(ip);
    await openLink(user, lastToken(email));
    const created = await user.send("POST", "/auth/account", {
      Name: email.split("@")[0],
      TermsVersion: deps.Config.TermsVersion,
    });
    if (created.Status !== 201) throw new Error(`account failed: ${created.Text}`);
    return user;
  }

  return {
    deps,
    startedRuns,
    setRunsDown: (down: boolean) => {
      runsDown = down;
    },
    raw: database.Raw,
    mails,
    logs,
    flush,
    lastToken,
    client,
    openLink,
    bootstrapAdmin,
    addUser,
    advance: (ms: number) => {
      clock += ms;
    },
    vectors,
    /** Replaces the scripted replies of the search embedding model. */
    scriptSearch: (replies: FakeReply[]) => {
      searchAi = new FakeWorkersAi(replies);
    },
    /** Takes search away, as a Worker without the AI binding has it. */
    unbindSearch: () => {
      searchOn = false;
      deps.Search = null;
    },
  };
}
