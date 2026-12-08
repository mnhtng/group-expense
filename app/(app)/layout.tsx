import { Suspense } from "react";
import Loading from "./loading";
import { requireUser } from "@/lib/auth/session";
import { NotificationUnreadProvider } from "@/components/notifications/notification-unread-provider";
import { NotificationNav } from "@/components/notifications/notification-nav";
import {SessionRefresh} from "@/components/auth/session-refresh";

async function AuthenticatedContent({ children }: { children: React.ReactNode }) {
  const user=await requireUser();
  return <NotificationUnreadProvider key={user.id}><div className="app-shell min-h-dvh">
    <SessionRefresh/>
    {children}
    <NotificationNav/>
  </div></NotificationUnreadProvider>;
}
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<Loading/>}>
    <AuthenticatedContent>{children}</AuthenticatedContent>
  </Suspense>;
}
