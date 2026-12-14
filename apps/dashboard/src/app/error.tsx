"use client";

import { ErrorView } from "../components/views";

/**
 * A server error: the digest is the reference that Next.js writes to the Worker log with the
 * error, and no stack trace reaches the page (REQ-DASH-014 AC3).
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorView reference={error.digest ?? null} onRetry={reset} />;
}
