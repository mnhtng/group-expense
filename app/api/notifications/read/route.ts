import { NextResponse } from "next/server";
import { withAuthenticatedApi } from "@/lib/security/api-guards";
import { dismissReadNotifications, unreadNotificationCount } from "@/lib/notifications/service";

export const DELETE = withAuthenticatedApi(async (_request, _context, user) => {
  try {
    const dismissed=await dismissReadNotifications(user.id);
    return NextResponse.json({dismissed,unreadCount:await unreadNotificationCount(user.id)});
  }catch{
    return NextResponse.json({error:"Không thể xóa thông báo đã đọc."},{status:500});
  }
});
