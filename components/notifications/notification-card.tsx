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
  const metadata=[row.actorName!=="Hệ thống"?row.actorName:null,row.groupName].filter(Boolean).join(" · ");
  const timestamp=formatDateTimeDMY(row.createdAt);
  // Do not repeat statuses that are already expressed by the title.
  const status=["cycle_locked","cycle_review","settlement_rejected","settlement_cancelled","cycle_dispute_closed","cycle_dispute_responded"].includes(row.kind)
    ?null:p.status;
  return <button type="button" disabled={disabled} onClick={onOpen}
    className={`relative flex min-h-[72px] w-full min-w-0 items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors hover:bg-secondary/60 active:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${row.readAt?"border-border/60 bg-card":"border-primary/25 bg-primary/[0.035]"}`}>
    <span className={`relative grid size-8 shrink-0 place-items-center rounded-lg ${colors[p.tone]}`}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[p.symbol]}/></svg>
      {!row.readAt&&<span aria-label="Chưa đọc" className="absolute -right-1 -top-1 size-2.5 rounded-full border-2 border-background bg-primary"/>}
    </span>
    <span className="min-w-0 flex-1 space-y-1">
      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <strong className="min-w-0 flex-1 text-[13px] font-semibold leading-tight [overflow-wrap:anywhere]">{p.title}</strong>
        {p.amount&&<strong className={`max-w-full text-right text-base font-semibold leading-tight tabular-nums [overflow-wrap:anywhere] ${moneyColor}`}>{p.amount}</strong>}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs leading-tight text-muted-foreground">
        <span title={metadata} className="min-w-0 flex-1 truncate">{metadata}</span>
        {p.directionLabel&&<span className="shrink-0">{p.directionLabel}</span>}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] leading-tight">
        {status&&<span className={`font-medium ${statusColors[p.tone]}`}>{status}</span>}
        {period&&<span className="min-w-0 break-words tabular-nums text-muted-foreground">{period}</span>}
        <span className="ml-auto tabular-nums text-muted-foreground">{timestamp}</span>
      </span>
      {/* Legacy/unknown events and reminders need their original context. */}
      {p.detail&&<span className="block text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">{p.detail}</span>}
    </span>
  </button>;
}
