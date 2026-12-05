import { Suspense } from "react";
import Loading from "./loading";
import {AppScrollPosition} from "@/components/ui/app-scroll-position";
import { requireUser } from "@/lib/auth/session";
import { NotificationBootstrap } from "@/components/notifications/notification-bootstrap";
import { NotificationUnreadProvider } from "@/components/notifications/notification-unread-provider";
import { NotificationNav } from "@/components/notifications/notification-nav";

async function AuthenticatedContent({ children }: { children: React.ReactNode }) {
  const user=await requireUser();
  return <NotificationUnreadProvider key={user.id}><div className="app-shell">
    <NotificationBootstrap/>
    <div className="app-content" id="app-content"><Suspense fallback={null}><AppScrollPosition/></Suspense>{children}</div>
    <NotificationNav/>
  </div></NotificationUnreadProvider>;
}
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<Loading/>}>
    <AuthenticatedContent>{children}</AuthenticatedContent>
  </Suspense>;
}
