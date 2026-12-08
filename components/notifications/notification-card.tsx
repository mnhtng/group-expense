import {formatDateDMY,formatDateTimeDMY} from "@/lib/date-format";
import {describeNotification} from "@/lib/notifications/presentation";
import type {Notification} from "@/components/notifications/notification-unread-provider";

const paths={
  transfer:"M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4",
  check:"M5 12l4 4L19 6",
  cross:"M7 7l10 10M17 7 7 17",
  calendar:"M7 3v4m10-4v4M4 9h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Z",
  repeat:"M5 7h13l-3-3m3 3-3 3M19 17H6l3 3m-3-3 3-3",
  message:"M4 5h16v11H10l-6 4V5Zm4 4h8m-8 3h5",
  bell:"M18 8a6 6 0 0 0-12 0c0 6-2 7-2 9h16c0-2-2-3-2-9M10 21h4",
  receipt:"M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2V3Zm4 6h6m-6 4h6",
};
const colors={
  attention:"bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  success:"bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  danger:"bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  neutral:"bg-secondary text-muted-foreground",
};
const statusColors={
  attention:"text-amber-800 dark:text-amber-300",
  success:"text-emerald-700 dark:text-emerald-300",
  danger:"text-red-700 dark:text-red-300",
  neutral:"text-muted-foreground",
};

export function NotificationCard({row,disabled,onOpen}:{row:Notification;disabled:boolean;onOpen:()=>void}){
  const p=describeNotification(row);
  const period=row.periodStart&&row.periodEndInclusive
    ?formatDateDMY(row.periodStart)+" – "+formatDateDMY(row.periodEndInclusive):null;
  const moneyColor=row.kind==="settlement_confirmed"&&row.direction==="receive"
    ?"text-emerald-700 dark:text-emerald-300":row.kind==="settlement_confirmed"&&row.direction==="pay"
      ?"text-red-700 dark:text-red-300":"text-foreground";
  return <button type="button" disabled={disabled} onClick={onOpen}
    className={`relative flex w-full min-w-0 items-start gap-3 rounded-2xl border px-3 py-3 text-left transition-colors hover:bg-secondary/60 active:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${row.readAt?"border-border/60 bg-card":"border-primary/25 bg-primary/[0.035]"}`}>
    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${colors[p.tone]}`}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[p.symbol]}/></svg>
    </span>
    <span className="min-w-0 flex-1 space-y-1.5">
      <span className="flex min-w-0 items-start gap-2">
        <strong className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug">{p.title}</strong>
        {!row.readAt&&<span aria-label="Chưa đọc" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"/>}
      </span>
      {p.amount&&<span className="block">
        <strong className={`block break-words text-xl font-semibold leading-tight tabular-nums ${moneyColor}`}>{p.amount}</strong>
        {p.directionLabel&&<span className="block text-xs text-muted-foreground">{p.directionLabel}</span>}
      </span>}
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
        {p.status&&<span className={`font-medium ${statusColors[p.tone]}`}>{p.status}</span>}
        {period&&<span className="break-words tabular-nums text-muted-foreground">{period}</span>}
      </span>
      {p.detail&&<span className="block break-words text-xs leading-relaxed text-muted-foreground">{p.detail}</span>}
      <span className="block break-words text-xs leading-relaxed text-muted-foreground">{row.actorName!=="Hệ thống"?row.actorName+" · ":""}{row.groupName}</span>
      <span className="block text-[11px] tabular-nums text-muted-foreground">{formatDateTimeDMY(row.createdAt)}</span>
    </span>
    <svg aria-hidden="true" className="mt-1 shrink-0 text-muted-foreground" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6"/></svg>
  </button>;
}
