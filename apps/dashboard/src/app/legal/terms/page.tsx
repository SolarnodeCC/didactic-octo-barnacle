import type { Metadata } from "next";
import { TermsView } from "../../../components/legal-views";

export const metadata: Metadata = { title: "Terms of use" };

export default function TermsPage() {
  return <TermsView />;
}
