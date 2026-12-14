import { HomeView } from "../components/views";
import { requireUser } from "../lib/server-session";

export default async function HomePage() {
  const me = await requireUser();
  return <HomeView me={me} />;
}
