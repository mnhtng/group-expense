import {AppIcon} from "@/components/ui/app-icon";
import Link from "next/link";
import {notFound} from "next/navigation";
import {requireUser} from "@/lib/auth/session";
import {getMemberRole,getGroupDetails} from "@/lib/groups/service";
import {getSettlementSettings} from "@/lib/settlement-cycles/settings";
import {listSettlementCycleHistoryPage} from "@/lib/settlement-cycles/lifecycle";
import {formatDateDMY} from "@/lib/date-format";
import {addCalendarDays} from "@/lib/settlement-cycles/calendar";
import {SegmentedNav} from "@/components/ui/app-screen";

const stateText={open:"Đang mở",review:"Chờ kiểm tra",locked:"Đã chốt số liệu"};
export default async function GroupCyclesPage({params,searchParams}:{
  params:Promise<{groupId:string}>;
  searchParams:Promise<{page?:string;tab?:string}>;
}){
  const {groupId}=await params;
  const {page:rawPage,tab:rawTab}=await searchParams;
  const tab=rawTab==="completed"?"completed":"active";
  const base=`/groups/${groupId}/cycles`;
  const pageHref=(p:number)=>`${base}?tab=${tab}&page=${p}`;
  const proposedPage=rawPage?Number(rawPage):1;
  const page=Number.isSafeInteger(proposedPage)&&proposedPage>0&&proposedPage<=100000?proposedPage:1;
  const user=await requireUser();
  if(!await getMemberRole(groupId,user.id))notFound();
  const [group,setting,records]=await Promise.all([
    getGroupDetails(groupId,user.id),
    getSettlementSettings(groupId,user.id),
    listSettlementCycleHistoryPage(groupId,user.id,page,tab),
  ]);
  if(!group)notFound();
  return <main className="app-page space-y-5">
    <Link href={`/groups/${groupId}`}
      className="-ml-2 inline-flex min-h-11 items-center rounded-xl px-2 text-sm text-muted-foreground">
      <span aria-hidden="true" className="mr-2">←</span> Về nhóm
    </Link>
    <header className="space-y-1">
      <h1 className="text-2xl font-semibold">Quyết toán</h1>
      <p className="text-sm text-muted-foreground">{group.name} · VND</p>
    </header>
    <SegmentedNav documentNavigation label="Trạng thái kỳ quyết toán" items={[
      {href:base+"?tab=active",label:"Chưa hoàn tất",active:tab==="active"},
      {href:base+"?tab=completed",label:"Đã hoàn tất",active:tab==="completed"},
    ]}/>
    <section aria-labelledby="cycle-list" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="cycle-list" className="text-lg font-semibold">{tab==="completed"?"Các kỳ đã hoàn tất":"Các kỳ chưa hoàn tất"}</h2>
        {setting.canManage&&<div className="flex flex-wrap gap-2"><Link href={`/groups/${groupId}/manage?section=cycle`} className="inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-medium">Cài đặt quyết toán</Link><Link
          href={`/groups/${groupId}/manage?section=periods`}
          className="inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-medium">
          Quản lý kỳ
        </Link></div>}
      </div>
      {records.cycles.length===0&&<div className="rounded-3xl border border-dashed p-6 text-sm text-muted-foreground">
        {tab==="completed"?"Chưa có kỳ nào hoàn tất quyết toán.":setting.canManage?"Chưa có kỳ quyết toán cần xử lý.":"Chưa có kỳ đã chốt sổ cần quyết toán."}
      </div>}
      {records.cycles.map(cycle=><Link key={cycle.id}
        href={`/groups/${groupId}/cycles/${cycle.id}`}
        className="flex min-h-24 items-center justify-between gap-3 rounded-3xl border bg-card p-4 transition-colors hover:bg-secondary/40 active:bg-secondary/60 sm:p-5">
        <div className="min-w-0 space-y-1.5">
          <h3 className="text-base font-semibold">
            {formatDateDMY(cycle.periodStart)} – {formatDateDMY(addCalendarDays(cycle.periodEnd,-1))}
          </h3>
          {setting.canManage&&<p className="text-xs text-muted-foreground">{cycle.source==="manual"?"Kỳ thủ công":"Theo lịch"} · {cycle.timeZone}</p>}
          <span className={cycle.settlementCompletedAt
            ?"inline-flex rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
            :"inline-flex rounded-full bg-secondary px-2.5 py-1 text-xs font-medium"}>
            {cycle.settlementCompletedAt?<span className="inline-flex items-center gap-1"><AppIcon name="check" size={14}/>Hoàn tất</span>:stateText[cycle.state]}
          </span>
        </div>
        <span aria-hidden="true" className="text-muted-foreground">→</span>
      </Link>)}
      {records.totalPages>1&&<nav aria-label="Phân trang lịch sử kỳ"
        className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
        <span>Trang {records.page}/{records.totalPages}</span>
        <div className="flex gap-2">
          {records.page>1&&<Link href={pageHref(records.page-1)}
            className="inline-flex min-h-11 items-center rounded-xl border px-4">Mới hơn</Link>}
          {records.page<records.totalPages&&<Link href={pageHref(records.page+1)}
            className="inline-flex min-h-11 items-center rounded-xl border px-4">Cũ hơn</Link>}
        </div>
      </nav>}
    </section>
  </main>;
}
