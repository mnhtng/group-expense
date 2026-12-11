import Link from "next/link";
import {AppIcon,EmptyState,GroupedList,NavigationRow} from "@/components/ui/app-screen";
import {DebtCard} from "@/components/debts/debt-card";
import type {DebtRow} from "@/lib/debts/service";
export const debtMoney=(n:string)=>new Intl.NumberFormat("vi-VN").format(BigInt(n))+" ₫";
type SummaryRow={key:string;name:string;context?:string;amountMinor:string;pendingMinor:string;obligationCount:number;href:string;tone:"pay"|"receive"|"neutral"};
export function DebtPeopleList({rows}:{rows:SummaryRow[]}){
  if(!rows.length)return <EmptyState>Không còn khoản nào.</EmptyState>;
  return <GroupedList label="Công nợ theo người">{rows.map(row=><Link key={row.key} href={row.href} className="app-list-row items-center gap-3">
    <div className="min-w-0 flex-1">
      <p className="font-semibold break-words">{row.name}</p>
      <p className="app-caption mt-1 break-words">{row.context?row.context+" · ":""}{row.obligationCount} khoản</p>
      {BigInt(row.pendingMinor)>0n&&<p className="app-caption mt-1">Có khoản chờ xác nhận</p>}
    </div>
    <strong className={`min-w-0 max-w-[45%] break-words text-right tabular-nums ${row.tone==="pay"?"text-money-out":row.tone==="receive"?"text-money-in":"text-foreground"}`}>{debtMoney(row.amountMinor)}</strong>
    <AppIcon name="next" className="shrink-0 size-5 text-muted-foreground"/>
  </Link>)}</GroupedList>;
}
export function DebtPagination({page,hasNext,href,label="Phân trang công nợ"}:{page:number;hasNext:boolean;href:(page:number)=>string;label?:string}){
  if(page===1&&!hasNext)return null;
  return <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 text-sm">
    {page>1?<Link href={href(page-1)} className="app-action app-action-secondary">Trang trước</Link>:<span/>}
    <span className="app-caption">Trang {page}</span>
    {hasNext&&page<100000?<Link href={href(page+1)} className="app-action app-action-secondary">Trang sau</Link>:<span/>}
  </nav>;
}
export function DebtPairItems({items,viewerId,showGroup,page,hasNext,href}:{items:DebtRow[];viewerId:string;showGroup:boolean;page:number;hasNext:boolean;href:(page:number)=>string}){
  return <section className="space-y-3" aria-label="Khoản chi liên quan">
    <h2 className="text-base font-semibold">Khoản chi liên quan</h2>
    {!items.length?<EmptyState>Không có khoản nào trên trang này.</EmptyState>:items.map(debt=><DebtCard key={debt.id} debt={debt} viewerId={viewerId} showGroup={showGroup}/>)}
    <DebtPagination page={page} hasNext={hasNext} href={href}/>
  </section>;
}
export function DebtGroupActions({groups,actorId,personId,direction}:{groups:{groupId:string;groupName:string;availableMinor:string}[];actorId:string;personId:string;direction:"pay"|"receive"}){
  return <GroupedList label="Thanh toán theo nhóm">{groups.filter(g=>BigInt(g.availableMinor)>0n).map(g=>{
    const q=new URLSearchParams({debtor:direction==="pay"?actorId:personId,creditor:direction==="pay"?personId:actorId});
    return <NavigationRow key={g.groupId} href={"/groups/"+g.groupId+"/settlements/new?"+q.toString()} title={"Thanh toán · "+g.groupName} value={"Có thể thanh toán "+debtMoney(g.availableMinor)} icon="wallet"/>;
  })}</GroupedList>;
}
