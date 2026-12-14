import { type ReactNode } from "react";
import { type SignedInUser } from "../lib/me";
import { CreateAccountForm } from "./create-account-form";
import { EmptyState, ErrorState, Page } from "./primitives";
import { Frame, SignedInShell } from "./shell";
import { SignInForm } from "./sign-in-form";

/**
 * The views of the foundation, apart from the data they need, so that tests render them with
 * hostile input and run the accessibility check on their markup (REQ-DASH-006, REQ-NFR-013).
 */

export function HomeView({ me }: { me: SignedInUser }) {
  return (
    <SignedInShell me={me} current="home">
      <Page title="Home">
        <EmptyState title="The summary of new opportunities comes with the home view">
          You are signed in as <span className="break-anywhere">{me.User.Name}</span> with the{" "}
          {me.User.Role} role.{" "}
          <a href="/opportunities" className="text-accent underline underline-offset-2">
            Open the ranked opportunities
          </a>
          .
        </EmptyState>
      </Page>
    </SignedInShell>
  );
}

export function SignInView({ next, expired }: { next: string | null; expired: boolean }) {
  return (
    <Frame>
      <Page title="Sign in">
        {expired ? (
          <p role="status" className="text-ink">
            Your session has ended. Sign in again to continue where you were.
          </p>
        ) : null}
        <p className="text-muted">
          Enter the address your invitation was sent to. We send a link that signs you in.
        </p>
        <SignInForm next={next} />
      </Page>
    </Frame>
  );
}

export function CreateAccountView({
  email,
  termsVersion,
}: {
  email: string;
  termsVersion: string;
}) {
  return (
    <Frame>
      <Page title="Create your account">
        <p className="text-muted">
          The invitation is for <span className="break-anywhere">{email}</span>.
        </p>
        <CreateAccountForm termsVersion={termsVersion} />
      </Page>
    </Frame>
  );
}

/**
 * A page that does not exist and a page the user may not see read the same, so that the answer
 * does not reveal which one it is (REQ-DASH-014 AC1).
 */
export function NotFoundView({ children }: { children?: ReactNode }) {
  return (
    <Frame>
      <Page title="Page not found">
        <EmptyState title="This page does not exist, or you do not have access to it.">
          <a href="/" className="text-accent underline underline-offset-2">
            Go to the opportunities
          </a>
        </EmptyState>
        {children}
      </Page>
    </Frame>
  );
}

/** An error page without a stack trace; the reference matches the log entry (REQ-DASH-014 AC3). */
export function ErrorView({
  reference,
  onRetry,
}: {
  reference: string | null;
  onRetry?: () => void;
}) {
  return (
    <Frame>
      <Page title="Something went wrong">
        <ErrorState title="The page could not be loaded." reference={reference}>
          Try again in a moment. If it keeps failing, send the reference to an administrator.
        </ErrorState>
        {onRetry === undefined ? null : (
          <button
            type="button"
            onClick={onRetry}
            className="rounded border border-line px-4 py-2 text-ink"
          >
            Try again
          </button>
        )}
      </Page>
    </Frame>
  );
}
