import { describe, expect, it, vi } from "vitest";

import { AccessVerifier, accessSubject, normaliseTeamDomain } from "./access.js";
import { accessRequired, verifyAccessToken } from "./environment.js";

const TEAM = "example.cloudflareaccess.com";
const AUD = "aud-tag-123";
const NOW_MS = Date.UTC(2026, 10, 24, 12, 0, 0);
const NOW_S = Math.floor(NOW_MS / 1000);

function base64Url(bytes: Uint8Array | string): string {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

async function keyPair(): Promise<{ publicKey: CryptoKey; privateKey: CryptoKey }> {
  return crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
}

async function sign(
  key: CryptoKey,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", kid: "k1", typ: "JWT" },
): Promise<string> {
  const signed = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signed),
  );
  return `${signed}.${base64Url(new Uint8Array(signature))}`;
}

const validClaims = {
  aud: [AUD],
  iss: `https://${TEAM}`,
  sub: "subject-1",
  email: "Owner@example.org",
  exp: NOW_S + 600,
  iat: NOW_S - 10,
};

async function setup() {
  const pair = await keyPair();
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const fetchKeys = vi.fn((_input: string | URL | Request, _init?: RequestInit) =>
    Promise.resolve(Response.json({ keys: [{ ...jwk, kid: "k1" }] })),
  );
  const verifier = new AccessVerifier({
    TeamDomain: TEAM,
    Audience: AUD,
    Fetch: fetchKeys as unknown as typeof fetch,
    Now: () => NOW_MS,
  });
  return { pair, verifier, fetchKeys };
}

describe("REQ-NFR-007: Access token verification on staging", () => {
  it("REQ-NFR-007: accepts a signed token for the audience and returns the subject and the address", async () => {
    const { pair, verifier, fetchKeys } = await setup();
    const token = await sign(pair.privateKey, validClaims);
    await expect(verifier.verify(token)).resolves.toEqual({
      Subject: "subject-1",
      Email: "owner@example.org",
    });
    expect(String(fetchKeys.mock.calls[0]?.[0])).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
    expect(fetchKeys.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
    await verifier.verify(token);
    expect(fetchKeys).toHaveBeenCalledTimes(1);
  });

  it("REQ-NFR-007: accepts a service token whose subject is empty and whose client is in common_name", async () => {
    const { pair, verifier } = await setup();
    const token = await sign(pair.privateKey, {
      ...validClaims,
      sub: "",
      common_name: "probe.access",
    });
    await expect(verifier.verify(token)).resolves.toEqual({
      Subject: "probe.access",
      Email: null,
    });
    expect(accessSubject({ sub: "", common_name: "probe.access" })).toBe("probe.access");
  });

  it("REQ-NFR-007: refuses a missing, malformed, or unsigned token", async () => {
    const { pair, verifier } = await setup();
    await expect(verifier.verify(null)).resolves.toBeNull();
    await expect(verifier.verify("not.a.token")).resolves.toBeNull();
    const token = await sign(pair.privateKey, validClaims, { alg: "none", kid: "k1" });
    await expect(verifier.verify(token)).resolves.toBeNull();
  });

  it("REQ-NFR-007: refuses another audience, another issuer, an expired token, or no identity", async () => {
    const { pair, verifier } = await setup();
    for (const claims of [
      { ...validClaims, aud: ["other"] },
      { ...validClaims, iss: "https://other.cloudflareaccess.com" },
      { ...validClaims, exp: NOW_S - 120 },
      { ...validClaims, nbf: NOW_S + 600 },
      { ...validClaims, sub: "" },
    ]) {
      await expect(verifier.verify(await sign(pair.privateKey, claims))).resolves.toBeNull();
    }
  });

  it("REQ-NFR-007: refuses a token signed by another key or with a changed payload", async () => {
    const { pair, verifier } = await setup();
    const other = await keyPair();
    await expect(verifier.verify(await sign(other.privateKey, validClaims))).resolves.toBeNull();
    const token = await sign(pair.privateKey, validClaims);
    const [header, , signature] = token.split(".");
    const forged = `${header}.${base64Url(JSON.stringify({ ...validClaims, sub: "admin" }))}.${signature}`;
    await expect(verifier.verify(forged)).resolves.toBeNull();
  });

  it("REQ-NFR-021: refuses every token when the key set is not a list of RSA keys (AC14)", async () => {
    const pair = await keyPair();
    const token = await sign(pair.privateKey, validClaims);
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    for (const body of [
      new Response("<html>login</html>"),
      Response.json({ keys: { k1: jwk } }),
      Response.json({ keys: [{ ...jwk, kid: "k1", n: 42 }] }),
      Response.json({ keys: [{ ...jwk, kid: "k1", kty: "EC" }] }),
    ]) {
      const verifier = new AccessVerifier({
        TeamDomain: TEAM,
        Audience: AUD,
        Fetch: (() => Promise.resolve(body)) as unknown as typeof fetch,
        Now: () => NOW_MS,
      });
      await expect(verifier.verify(token)).resolves.toBeNull();
    }
  });

  it("REQ-NFR-007: accepts only Cloudflare Access team domains", () => {
    expect(normaliseTeamDomain("https://Example.cloudflareaccess.com/")).toBe(TEAM);
    expect(normaliseTeamDomain("example.org")).toBeNull();
    expect(normaliseTeamDomain("")).toBeNull();
  });
});

describe("REQ-NFR-007 AC5: where Access is the sign-in", () => {
  it("REQ-NFR-007: requires Access only in staging", () => {
    expect(accessRequired({ ENVIRONMENT: "staging" })).toBe(true);
    for (const name of ["local", "preview", "e2e"]) {
      expect(accessRequired({ ENVIRONMENT: name })).toBe(false);
    }
    expect(accessRequired({})).toBe(false);
  });

  it("REQ-NFR-007: refuses every token while the team domain or the audience is missing", async () => {
    const { pair } = await setup();
    const token = await sign(pair.privateKey, validClaims);
    for (const env of [{}, { ACCESS_TEAM_DOMAIN: TEAM }, { ACCESS_AUD: AUD }]) {
      await expect(
        verifyAccessToken({ ENVIRONMENT: "staging", ...env }, token),
      ).resolves.toBeNull();
    }
  });
});
