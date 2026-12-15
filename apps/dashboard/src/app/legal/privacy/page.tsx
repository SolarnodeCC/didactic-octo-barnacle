import type { Metadata } from "next";
import { PrivacyView } from "../../../components/legal-views";

export const metadata: Metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return <PrivacyView />;
}
