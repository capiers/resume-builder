import { redirect } from "next/navigation";

/**
 * The root sends people to the guided start rather than straight into Import. On a shared
 * install the first thing a new person needs is to pick or create a profile — not a form that
 * assumes one already exists.
 */
export default function HomePage() {
  redirect("/start");
}
