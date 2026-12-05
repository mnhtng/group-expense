import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

// React cache deduplicates within a server render only, never across users or requests.
export const getCurrentSession = cache(async function getCurrentSession() {
  return auth.api.getSession({ headers: await headers() });
});

export async function requireUser() {
  const session = await getCurrentSession();
  if (!session?.user) redirect("/sign-in");
  return session.user;
}
