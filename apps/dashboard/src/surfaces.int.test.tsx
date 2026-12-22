import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CreateAccountView,
  LinkContinueView,
  LinkProblemView,
  SignInSentView,
  SignInView,
} from "./components/views";
import { SignedInShell } from "./components/shell";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

function page(view: ReactElement, title: string): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>{title}</title>
      </head>
      <body>{view}</body>
    </html>,
  )}`;
}

function user(role: "analyst" | "admin"): SignedInUser {
  return {
    Kind: "user",
    OrganizationId: "org_1",
    User: {
      Id: "usr_1",
      Email: "ada@example.com",
      Name: "Ada",
      Role: role,
      Status: "active",
      CreatedAt: "2026-12-14T00:00:00.000Z",
    },
  };
}

describe("REQ-ACC-004, REQ-ACC-010, REQ-DASH-001: remaining screens", () => {
  it("REQ-ACC-004: check your email, continue, and link problem have no WCAG 2.2 A or AA violation", async () => {
    for (const view of [
      <SignInSentView key="sent" />,
      <LinkContinueView key="continue" token={"a".repeat(43)} />,
      <LinkProblemView key="problem" />,
      <CreateAccountView key="welcome" email="ada@example.com" termsVersion="terms-1" />,
      <SignInView key="in" next={null} expired={false} />,
    ]) {
      const { violations } = await checkAccessibility(page(view, "Account"));
      expect(violations).toEqual([]);
    }
  });

  it("REQ-ACC-010: the shell links Settings for every signed-in role", async () => {
    const { document, violations } = await checkAccessibility(
      page(
        <SignedInShell me={user("analyst")} current="settings">
          <p>Settings</p>
        </SignedInShell>,
        "Settings",
      ),
    );
    expect(violations).toEqual([]);
    expect(document.querySelector('nav a[href="/settings"]')).not.toBeNull();
    expect(document.querySelector('nav a[href="/admin/invitations"]')).toBeNull();
  });

  it("REQ-ADM-004: the admin shell lists the inventory admin paths", async () => {
    const { document } = await checkAccessibility(
      page(
        <SignedInShell me={user("admin")} current="operations">
          <p>Operations</p>
        </SignedInShell>,
        "Operations",
      ),
    );
    for (const href of [
      "/admin/pipeline",
      "/admin/usage",
      "/admin/operations",
      "/admin/invitations",
      "/admin/users",
      "/admin/audit",
      "/settings",
    ]) {
      expect(document.querySelector(`nav a[href="${href}"]`)).not.toBeNull();
    }
  });
});
