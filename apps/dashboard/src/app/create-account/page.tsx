import { redirect } from "next/navigation";

/** The inventory path is `/welcome`; older links still land there. */
export default function CreateAccountRedirect() {
  redirect("/welcome");
}
