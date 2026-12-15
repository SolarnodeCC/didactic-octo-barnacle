import type { Metadata } from "next";
import { SupportView } from "../../components/legal-views";
import { supportEmail } from "../../lib/env";

export const metadata: Metadata = { title: "Support" };

export default async function SupportPage() {
  return <SupportView email={await supportEmail()} />;
}
