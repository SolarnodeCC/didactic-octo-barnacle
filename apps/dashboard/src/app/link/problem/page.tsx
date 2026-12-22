import type { Metadata } from "next";
import { LinkProblemView } from "../../../components/views";

export const metadata: Metadata = { title: "Link problem" };

export default function LinkProblemPage() {
  return <LinkProblemView />;
}
