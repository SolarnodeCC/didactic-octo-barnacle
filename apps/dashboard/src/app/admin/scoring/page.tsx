import { redirect } from "next/navigation";

/** Score models now live on the operations screen of the inventory. */
export default function ScoringRedirect() {
  redirect("/admin/operations");
}
