import type { Metadata } from "next";
import { type ReactNode } from "react";
// The fonts of ADR 0024, served from the dashboard's own origin under `font-src 'self'` (ADR 0176).
import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/source-serif-4";
import "./globals.css";

// Every page is rendered per request: each response carries its own script nonce (ADR 0159).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Research Opportunities", template: "%s · Research Opportunities" },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-bg font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
