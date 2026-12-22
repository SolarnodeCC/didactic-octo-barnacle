import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";

import { buildE2eSeed } from "../../api/src/test/e2e-seed.js";
import { E2E_PORT } from "../playwright.config.js";

const DASHBOARD = join(import.meta.dirname, "..");
const STATE = join(DASHBOARD, ".wrangler", "e2e");
const API_CONFIG = join(DASHBOARD, "..", "api", "wrangler.toml");

function wrangler(args: string[]): void {
  const result = spawnSync("pnpm", ["exec", "wrangler", ...args], {
    cwd: DASHBOARD,
    stdio: "inherit",
    env: { ...process.env, CI: "true" },
  });
  if (result.status !== 0) throw new Error(`wrangler ${args[0] ?? ""} failed`);
}

function answers(url: string, ca: Buffer): Promise<boolean> {
  return new Promise((resolve) => {
    const request = httpsRequest(url, { ca }, (response) => {
      response.resume();
      resolve((response.statusCode ?? 500) < 400);
    });
    request.on("error", () => resolve(false));
    request.end();
  });
}

function writeLocalCert(directory: string): { Key: string; Cert: string } {
  const key = join(directory, "e2e-key.pem");
  const cert = join(directory, "e2e-cert.pem");
  const result = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "2",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  if (result.status !== 0) throw new Error("openssl could not write the e2e certificate");
  return { Key: key, Cert: cert };
}

async function waitFor(url: string, ca: Buffer, deadline: number): Promise<void> {
  while (Date.now() < deadline) {
    if (await answers(url, ca)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not answer in time`);
}

/**
 * A fresh local D1 database with the migrations and the seed, then the dashboard and the API Worker
 * in one `wrangler dev` on HTTPS with the `e2e` environment. The sessions reach the tests in
 * `E2E_SESSIONS`, the ended session in `E2E_EXPIRED_SESSION`, and the one-time links in
 * `E2E_LINKS`; `E2E_LOG` names the log of the Workers; the returned function stops the Workers.
 */
export default async function globalSetup(): Promise<() => void> {
  rmSync(STATE, { recursive: true, force: true });
  mkdirSync(STATE, { recursive: true });
  const tls = writeLocalCert(STATE);
  const target = ["-c", API_CONFIG, "-e", "e2e", "--persist-to", STATE];
  wrangler(["d1", "migrations", "apply", "roi-local", "--local", ...target]);
  const seed = await buildE2eSeed();
  const seedFile = join(STATE, "seed.sql");
  writeFileSync(seedFile, seed.Sql);
  wrangler(["d1", "execute", "roi-local", "--local", "--file", seedFile, ...target]);
  process.env.E2E_SESSIONS = JSON.stringify(seed.Sessions);
  process.env.E2E_EXPIRED_SESSION = seed.ExpiredSession;
  process.env.E2E_LINKS = JSON.stringify(seed.Links);

  // The Workers' output goes to a file and is printed only when they do not start.
  const logFile = join(STATE, "wrangler-dev.log");
  process.env.E2E_LOG = logFile;
  const log = openSync(logFile, "w");
  const server = spawn(
    "pnpm",
    [
      "exec",
      "wrangler",
      "dev",
      "-c",
      "wrangler.toml",
      "-c",
      API_CONFIG,
      "-e",
      "e2e",
      "--port",
      String(E2E_PORT),
      "--local-protocol",
      "https",
      "--https-key-path",
      tls.Key,
      "--https-cert-path",
      tls.Cert,
      "--persist-to",
      STATE,
    ],
    { cwd: DASHBOARD, stdio: ["ignore", log, log], detached: true },
  );
  const stop = () => {
    if (server.pid !== undefined) process.kill(-server.pid, "SIGTERM");
  };
  try {
    await waitFor(
      `https://localhost:${E2E_PORT}/sign-in`,
      readFileSync(tls.Cert),
      Date.now() + 90_000,
    );
  } catch (caught) {
    stop();
    console.error(readFileSync(logFile, "utf8").slice(-8000));
    throw caught;
  }
  return stop;
}
