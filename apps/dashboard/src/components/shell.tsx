import { type ReactNode } from "react";
import { type SignedInUser } from "../lib/me";
import { SignOutButton } from "./sign-out-button";

/** The frame of every page: a skip link, the site name, the main landmark, and the footer. */
export function Frame({ children, header }: { children: ReactNode; header?: ReactNode }) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:bg-white focus:p-2"
      >
        Skip to content
      </a>
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-3">
          <a href="/" className="font-display text-xl text-ink">
            Research Opportunities
          </a>
          {header}
        </div>
      </header>
      <main id="main" tabIndex={-1} className="pb-16">
        {children}
      </main>
      <LegalFooter />
    </>
  );
}

/**
 * The signed-in shell (REQ-DASH-001): navigation and the account menu. The user's name is
 * text a person typed, so it is rendered as text like any other.
 */
export function SignedInShell({
  me,
  current,
  children,
}: {
  me: SignedInUser;
  current?:
    | "home"
    | "opportunities"
    | "matrix"
    | "trends"
    | "usage"
    | "pipeline"
    | "scoring"
    | "operations"
    | "invitations"
    | "users"
    | "audit"
    | "settings";
  children: ReactNode;
}) {
  return (
    <Frame
      header={
        <div className="flex flex-wrap items-center gap-6">
          <nav aria-label="Main" className="flex flex-wrap items-center gap-4">
            <NavLink href="/" active={current === "home"}>
              Home
            </NavLink>
            <NavLink href="/opportunities" active={current === "opportunities"}>
              Opportunities
            </NavLink>
            <NavLink href="/matrix" active={current === "matrix"}>
              Matrix
            </NavLink>
            <NavLink href="/trends" active={current === "trends"}>
              Trends
            </NavLink>
            {me.User.Role === "admin" ? (
              <>
                <NavLink href="/admin/pipeline" active={current === "pipeline"}>
                  Pipeline
                </NavLink>
                <NavLink href="/admin/usage" active={current === "usage"}>
                  Usage
                </NavLink>
                <NavLink href="/admin/operations" active={current === "operations"}>
                  Operations
                </NavLink>
                <NavLink href="/admin/invitations" active={current === "invitations"}>
                  Invitations
                </NavLink>
                <NavLink href="/admin/users" active={current === "users"}>
                  Users
                </NavLink>
                <NavLink href="/admin/audit" active={current === "audit"}>
                  Audit log
                </NavLink>
              </>
            ) : null}
          </nav>
          <nav aria-label="Account" className="flex flex-wrap items-center gap-4">
            <span className="text-sm text-muted">
              <span className="break-anywhere">{me.User.Name}</span> · {me.User.Role}
            </span>
            <NavLink href="/settings" active={current === "settings"}>
              Settings
            </NavLink>
            <SignOutButton />
          </nav>
        </div>
      }
    >
      {children}
    </Frame>
  );
}

function NavLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={active ? "font-semibold text-ink underline underline-offset-4" : "text-accent"}
    >
      {children}
    </a>
  );
}

/** The terms, the privacy policy, and support, linked from every page (REQ-ACC-011 AC1). */
export function LegalFooter() {
  return (
    <footer className="border-t border-line bg-white">
      <nav
        aria-label="Legal"
        className="mx-auto flex w-full max-w-5xl flex-wrap gap-4 px-6 py-3 text-sm"
      >
        <a href="/legal/terms" className="text-accent">
          Terms of use
        </a>
        <a href="/legal/privacy" className="text-accent">
          Privacy policy
        </a>
        <a href="/support" className="text-accent">
          Support
        </a>
      </nav>
    </footer>
  );
}
