import type { Metadata } from "next";
import { SignInSentView } from "../../../components/views";

export const metadata: Metadata = { title: "Check your email" };

export default function SignInSentPage() {
  return <SignInSentView />;
}
