"use client";
import {AppIcon} from "@/components/ui/app-icon";
import {NotificationCard} from "@/components/notifications/notification-card";
import { useRouter } from "next/navigation";
import {useId,useState} from "react";
import {useNotificationUnread} from "@/components/notifications/notification-unread-provider";
import type {Notification} from "@/components/notifications/notification-unread-provider";
export function NotificationInbox(){
  const router=useRouter();
  const {rows,nextCursor,unread,busy,error,mutating,loadingMore,loadMore,markRead,markAll,clearRead}=useNotificationUnread();
  const [confirmClear,setConfirmClear]=useState(false);
  const [actionsOpen,setActionsOpen]=useState(false);
  const actionsId=useId();
  async function open(row:Notification){
    if(mutating)return;
    if(!row.readAt&&!await markRead(row.id))return;
    router.push(row.href);
  }
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="sr-only">{unread===null?"Chưa tải số thông báo":`${unread} chưa đọc`}</p>
      <div className="min-w-0 flex-1"/>
      <button type="button" aria-label="Thao tác thông báo" aria-expanded={actionsOpen} aria-controls={actionsId} onClick={()=>setActionsOpen(v=>!v)} className="flex size-11 items-center justify-center rounded-xl border"><AppIcon name="more"/></button>
    </div>
    <div id={actionsId} hidden={!actionsOpen}>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={mutating||unread===null||unread===0} onClick={markAll}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 py-2 text-sm disabled:opacity-50"><AppIcon name="checkAll" size={16}/>Đọc tất cả</button>
        <button type="button" disabled={mutating||busy||unread===null||rows.length===0}
          onClick={()=>{setConfirmClear(true);setActionsOpen(false);}}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 py-2 text-sm disabled:opacity-50"><AppIcon name="trash" size={16}/>Xóa đã đọc</button>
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
    <ul aria-label="Danh sách thông báo" className="space-y-1.5">
      {rows.map(row=><li key={row.id} className="min-w-0">
        <NotificationCard row={row} disabled={mutating} onOpen={()=>void open(row)}/>
      </li>)}
    </ul>
    {nextCursor&&<button type="button" disabled={loadingMore||mutating}
      onClick={()=>{if(!loadingMore)void loadMore();}}
      className="min-h-11 w-full rounded-xl border px-4 py-3 text-sm disabled:opacity-50">
      {loadingMore?"Đang tải...":"Tải thêm"}
    </button>}
  </section>;
}
