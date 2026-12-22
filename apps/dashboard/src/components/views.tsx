import { type ReactNode } from "react";
import { CreateAccountForm } from "./create-account-form";
import { LinkContinueForm } from "./link-continue-form";
import { EmptyState, ErrorState, Page } from "./primitives";
import { Frame } from "./shell";
import { SignInForm } from "./sign-in-form";
import { SignInSentPanel } from "./sign-in-sent";

/**
 * The views of the foundation, apart from the data they need, so that tests render them with
 * hostile input and run the accessibility check on their markup (REQ-DASH-006, REQ-NFR-013).
 */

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

export function SignInSentView() {
  return (
    <Frame>
      <Page title="Check your email">
        <SignInSentPanel />
      </Page>
    </Frame>
  );
}

export function LinkContinueView({ token }: { token: string | null }) {
  return (
    <Frame>
      <Page title="Continue">
        <p className="text-muted">Press Continue to finish signing in.</p>
        <LinkContinueForm token={token} />
      </Page>
    </Frame>
  );
}

export function LinkProblemView() {
  return (
    <Frame>
      <Page title="This link cannot be used">
        <p className="text-ink">
          The link is expired, already used, or not valid. Ask for a new one. This page does not say
          whether an account exists.
        </p>
        <p>
          <a href="/sign-in" className="text-accent underline underline-offset-2">
            Request a new link
          </a>
        </p>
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
