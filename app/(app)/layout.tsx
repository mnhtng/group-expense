import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { NotificationBootstrap } from "@/components/notifications/notification-bootstrap";
import { NotificationUnreadProvider } from "@/components/notifications/notification-unread-provider";
import { NotificationNav } from "@/components/notifications/notification-nav";

async function AuthenticatedContent({ children }: { children: React.ReactNode }) {
  const user=await requireUser();
  return <NotificationUnreadProvider key={user.id}><div className="app-shell min-h-dvh">
    <NotificationBootstrap/>
    {children}
    <NotificationNav/>
  </div></NotificationUnreadProvider>;
}
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={
    <main className="app-page" role="status">Đang xác thực phiên đăng nhập...</main>
  }>
    <AuthenticatedContent>{children}</AuthenticatedContent>
  </Suspense>;
}
