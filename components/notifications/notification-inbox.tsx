"use client";
import { formatDateTimeDMY } from "@/lib/date-format";
import { useRouter } from "next/navigation";
import {useState} from "react";
import {useNotificationUnread} from "@/components/notifications/notification-unread-provider";
import type {Notification} from "@/components/notifications/notification-unread-provider";
export function NotificationInbox(){
  const router=useRouter();
  const {rows,nextCursor,unread,busy,error,mutating,loadingMore,loadMore,markRead,markAll,clearRead}=useNotificationUnread();
  const [confirmClear,setConfirmClear]=useState(false);
  async function open(row:Notification){
    if(mutating)return;
    if(!row.readAt&&!await markRead(row.id))return;
    router.push(row.href);
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">{unread===null?"Chưa tải số thông báo":`${unread} chưa đọc`}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={mutating||unread===null||unread===0} onClick={markAll}
          className="min-h-11 rounded-xl border px-3 py-2 text-sm disabled:opacity-50">Đọc tất cả</button>
        <button type="button" disabled={mutating||busy||unread===null||rows.length===0}
          onClick={()=>setConfirmClear(true)}
          className="min-h-11 rounded-xl border px-3 py-2 text-sm disabled:opacity-50">Xóa đã đọc</button>
      </div>
    </div>
    {confirmClear&&<div role="group" aria-label="Xác nhận xóa thông báo đã đọc" className="rounded-xl border p-3 space-y-3">
      <p className="text-sm">Xóa tất cả thông báo đã đọc khỏi hộp thư? Thông báo chưa đọc và giao dịch vẫn được giữ nguyên.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={mutating} onClick={()=>setConfirmClear(false)} className="min-h-11 rounded-xl border px-3">Hủy</button>
        <button type="button" disabled={mutating} onClick={async()=>{if(await clearRead())setConfirmClear(false);}}
          className="min-h-11 rounded-xl bg-destructive px-3 text-white disabled:opacity-50">Xóa đã đọc</button>
      </div>
    </div>}
    {error&&<p role="alert" className="rounded-xl border p-3 text-sm text-destructive">{error}</p>}
    {busy&&<p role="status" className="text-sm text-muted-foreground">Đang tải thông báo...</p>}
    {!busy&&!error&&rows.length===0&&<p className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground">
      Chưa có thông báo.
    </p>}
    <div className="space-y-3">
      {rows.map(row=><button type="button" key={row.id} disabled={mutating} onClick={()=>void open(row)}
        className={`block w-full rounded-2xl border p-4 text-left ${row.readAt?"bg-card":"bg-secondary"}`}>
        <div className="flex items-start gap-3">
          {!row.readAt&&<span aria-label="Chưa đọc" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary"/>}
          <div className="min-w-0 flex-1">
            <strong className="block text-sm">{row.title}</strong>
            <p className="mt-1 line-clamp-2 text-sm">{row.body}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {row.actorName} · {row.groupName} · {formatDateTimeDMY(row.createdAt)}
            </p>
          </div>
        </div>
      </button>)}
    </div>
    {nextCursor&&<button type="button" disabled={loadingMore||mutating}
      onClick={()=>{if(!loadingMore)void loadMore();}}
      className="min-h-11 w-full rounded-xl border px-4 py-3 text-sm disabled:opacity-50">
      {loadingMore?"Đang tải...":"Tải thêm"}
    </button>}
  </section>;
}
