import type { Metadata } from "next";
import { type ReactNode } from "react";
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
