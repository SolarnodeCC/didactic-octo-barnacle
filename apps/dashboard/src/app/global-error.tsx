"use client";

import "./globals.css";
import { ErrorView } from "../components/views";

/** An error in the root layout itself; it renders its own document (REQ-DASH-014 AC3). */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-bg font-sans text-ink">
        <ErrorView reference={error.digest ?? null} />
      </body>
    </html>
  );
}
