import type { Metadata } from "next";
import { LinkContinueView } from "../../../components/views";

export const metadata: Metadata = { title: "Continue" };

export default async function LinkContinuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : null;
  return <LinkContinueView token={token} />;
}
