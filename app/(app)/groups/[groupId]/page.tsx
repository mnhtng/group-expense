import {requireUser} from "@/lib/auth/session";
import {getGroupDetails,getMemberRole} from "@/lib/groups/service";
import {countExpenseStatuses,listExpenses,getGroupSpendingSummary,type ExpenseListFilter} from "@/lib/expenses/service";
import {ActionLink,AppIcon,EmptyState,GroupedList,PageHeader,SegmentedNav} from "@/components/ui/app-screen";
import Link from "next/link";
import {DebtPagination} from "@/components/debts/debt-people-list";
import {debtHref,debtPageNumber} from "@/lib/debts/people-ux";
import {formatDateDMY} from "@/lib/date-format";
import {notFound,redirect} from "next/navigation";
const vnd=(v:string)=>new Intl.NumberFormat("vi-VN").format(BigInt(v))+" ₫";
export default async function GroupPage({params,searchParams}:{
  params:Promise<{groupId:string}>;searchParams:Promise<{invite?:string;invoices?:string;page?:string}>;
}){
  const {groupId}=await params,{invite,invoices,page:rawPage}=await searchParams;
  const page=debtPageNumber(rawPage);
  const user=await requireUser();
  if(!await getMemberRole(groupId,user.id))notFound();
  const group=await getGroupDetails(groupId,user.id);if(!group)notFound();
  if(invite)redirect(`/groups/${groupId}/manage?section=invite&invite=${encodeURIComponent(invite)}`);
  const filter:ExpenseListFilter=invoices==="all"?"all":invoices==="completed"?"completed":"active";
  const [expenses,counts,spending]=await Promise.all([listExpenses(groupId,user.id,filter,page),countExpenseStatuses(groupId,user.id),getGroupSpendingSummary(groupId,user.id)]);
  const count=filter==="all"?counts.active+counts.completed:counts[filter];
  const base=`/groups/${groupId}`;
  return <main className="app-page space-y-6">
    <PageHeader title={group.name} backHref="/groups" backLabel="Nhóm" action={
      <Link href={`${base}/manage`} aria-label="Quản lý nhóm" className="flex size-12 items-center justify-center rounded-full bg-card"><AppIcon name="more"/></Link>}/>
    <SegmentedNav label="Trong nhóm" items={[{href:base,label:"Chi tiêu",active:true},{href:base+"/debts",label:"Công nợ",active:false},{href:base+"/cycles",label:"Quyết toán",active:false}]}/>
    <section aria-label="Chi tiêu của nhóm" className="grid grid-cols-2 gap-3 border-b pb-4">
      <p className="col-span-2 app-caption">Từ khi tạo nhóm</p>
      <div className="min-w-0"><p className="app-caption">Phần của bạn</p><p className="text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">{vnd(spending.personalShareMinor)}</p></div>
      <div className="min-w-0"><p className="app-caption">Tổng chi nhóm</p><p className="text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">{vnd(spending.groupTotalMinor)}</p></div>
    </section>
    <div className="flex flex-wrap items-center justify-end gap-3">
      <ActionLink href={base+"/expenses/new"}><AppIcon name="add"/>Thêm khoản</ActionLink></div>
    <SegmentedNav label="Lọc khoản chi" items={[
      {href:base+"?invoices=all",label:"Tất cả",active:filter==="all"},
      {href:base,label:"Chưa chốt",active:filter==="active"},
      {href:base+"?invoices=completed",label:"Đã chốt",active:filter==="completed"},
    ]}/>
    {expenses.length===0?<EmptyState>{page>1?"Không có khoản chi trên trang này.":filter==="completed"?"Chưa có khoản đã chốt.":"Chưa có khoản chi."}</EmptyState>:
      <GroupedList label="Danh sách khoản chi">{expenses.map(invoice=>{
        const pending=BigInt(invoice.pendingMinor)>0n;
        const paid=BigInt(invoice.remainingMinor)===0n&&!pending;
        const status=invoice.completedAt?"Đã chốt":pending?"Chờ xác nhận":paid?"Chờ chốt":"Còn nợ";
        return <Link key={invoice.id} href={`${base}/expenses/${invoice.id}`} className="app-list-row items-start">
          <div className="min-w-0 flex-1 space-y-1">
            <strong className="block break-words text-lg">{invoice.title}</strong>
            <p className="app-caption">{invoice.payerId===user.id?"Bạn":invoice.payerName} đã ứng · {formatDateDMY(invoice.occurredOn)}</p>
            <span className={`text-sm ${paid||invoice.completedAt?"text-money-in":"text-muted-foreground"}`}>{status}</span>
          </div>
          <strong className="min-w-0 max-w-[48%] [overflow-wrap:anywhere] text-right text-lg tabular-nums">{vnd(invoice.totalMinor)}</strong>
        </Link>;
      })}</GroupedList>}
    <DebtPagination label="Phân trang khoản chi" page={page} hasNext={page*100<count} href={n=>debtHref(base,{invoices:filter==="active"?undefined:filter,page:n})}/>
  </main>;
}
