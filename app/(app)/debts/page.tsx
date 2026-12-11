import Link from "next/link";
import {requireUser} from "@/lib/auth/session";
import {listPersonalDebts,listDebtPairPage,sumDebtAmounts} from "@/lib/debts/service";
import {listPersonalSettlementPage} from "@/lib/settlements/service";
import {groupDebtsByPerson,debtHref,debtPageNumber} from "@/lib/debts/people-ux";
import {DebtPeopleList,DebtPairItems,DebtPagination,DebtGroupActions,debtMoney as vnd} from "@/components/debts/debt-people-list";
import {formatDateTimeDMY} from "@/lib/date-format";
import {EmptyState,GroupedList,NavigationRow,PageHeader,SegmentedNav} from "@/components/ui/app-screen";
const labels={pending:"Chờ xác nhận",confirmed:"Đã hoàn tất",rejected:"Đã từ chối",cancelled:"Đã hủy"} as const;
export default async function DebtsPage({searchParams}:{searchParams:Promise<{tab?:string;person?:string;page?:string;direction?:string;group?:string}>}){
  const user=await requireUser(),q=await searchParams,raw=q.tab;
  const tab=raw==="receive"||raw==="pending"||raw==="history"?raw:"pay";
  const page=debtPageNumber(q.page),person=typeof q.person==="string"?q.person:undefined;
  if(tab==="pending"||tab==="history"){
    const direction=q.direction==="pay"||q.direction==="receive"?q.direction:undefined;
    const groupId=typeof q.group==="string"?q.group:undefined;
    const {items,hasNext}=await listPersonalSettlementPage(user.id,{pendingOnly:tab==="pending",counterpartyId:person,direction,groupId,page});
    const href=(n:number)=>debtHref("/debts",{tab,person,direction,group:groupId,page:n});
    return <main className="app-page space-y-6">
      <PageHeader title={tab==="history"?"Lịch sử trả tiền":"Công nợ"} backHref={tab==="history"?"/debts":undefined} backLabel="Công nợ"/>
      {tab==="pending"&&<SegmentedNav label="Loại công nợ" items={[
        {href:"/debts",label:"Cần trả",active:false},{href:"/debts?tab=receive",label:"Cần nhận",active:false},{href:"/debts?tab=pending",label:"Chờ xác nhận",active:true},
      ]}/>}
      {person&&<p className="app-caption">{items.length?(items[0].debtorId===user.id?items[0].creditorName:items[0].debtorName):"Lịch sử với người đã chọn"}{direction?" · "+(direction==="pay"?"Cần trả":"Cần nhận"):""}</p>}
      {!items.length?<EmptyState>{tab==="pending"?"Không có yêu cầu chờ trên trang này.":"Chưa có giao dịch trên trang này."}</EmptyState>:<GroupedList>
        {items.map(s=><Link key={s.id} href={`/groups/${s.groupId}/settlements/${s.id}`} className="app-list-row items-start">
          <div className="min-w-0 flex-1"><strong>{s.status==="pending"?(s.initiatedBy===user.id?`Chờ ${s.debtorId===user.id?s.creditorName:s.debtorName} xác nhận`:"Chờ bạn xác nhận"):labels[s.status]}</strong>
            <p className="app-caption mt-1 break-words">{s.debtorName} trả {s.creditorName}</p><p className="app-caption break-words">{s.groupName} · {formatDateTimeDMY(s.createdAt)}</p></div>
          <strong className={`max-w-[45%] break-words text-right text-lg tabular-nums ${s.debtorId===user.id?"text-money-out":"text-money-in"}`}>{vnd(s.amountMinor)}</strong>
        </Link>)}
      </GroupedList>}
      <DebtPagination page={page} hasNext={hasNext} href={href}/>
      {tab==="pending"&&<GroupedList><NavigationRow href="/debts?tab=history" title="Lịch sử trả tiền"/></GroupedList>}
    </main>;
  }
  const debts=await listPersonalDebts(user.id),people=groupDebtsByPerson(debts,tab);
  const selected=person?people.find(p=>p.id===person):undefined;
  const amountColor=tab==="pay"?"text-money-out":"text-money-in";
  const root=debtHref("/debts",{tab});
  if(person){
    if(!selected)return <main className="app-page space-y-6"><PageHeader title="Công nợ" backHref={root}/><EmptyState>Không còn khoản nợ liên quan đến người này.</EmptyState><GroupedList><NavigationRow href={debtHref("/debts",{tab:"history",person,direction:tab})} title="Lịch sử trả tiền"/></GroupedList></main>;
    const result=await listDebtPairPage(user.id,tab==="pay"?user.id:selected.id,tab==="pay"?selected.id:user.id,undefined,page);
    return <main className="app-page space-y-6">
      <PageHeader title={selected.name} backHref={root} backLabel="Công nợ"/>
      <div className="space-y-1"><p className="text-muted-foreground">{tab==="pay"?"Bạn cần trả":"Bạn cần nhận"}</p><p className={`app-money ${amountColor}`}>{vnd(selected.amountMinor)}</p><p className="app-caption">{selected.obligationCount} khoản · {selected.groups.length} nhóm</p>{BigInt(selected.pendingMinor)>0n&&<p className="app-caption">Chờ xác nhận: {vnd(selected.pendingMinor)} (chưa trừ khỏi công nợ)</p>}</div>
      {selected.groups.some(g=>BigInt(g.availableMinor)>0n)&&<DebtGroupActions groups={selected.groups} actorId={user.id} personId={selected.id} direction={tab}/>}
      <DebtPairItems items={result.items} viewerId={user.id} showGroup page={page} hasNext={result.hasNext} href={n=>debtHref("/debts",{tab,person,page:n})}/>
      <GroupedList><NavigationRow href={debtHref("/debts",{tab:"history",person,direction:tab})} title="Lịch sử trả tiền"/></GroupedList>
    </main>;
  }
  const total=sumDebtAmounts(people);
  return <main className="app-page space-y-6">
    <PageHeader title="Công nợ"/>
    <SegmentedNav label="Loại công nợ" items={[
      {href:"/debts",label:"Cần trả",active:tab==="pay"},
      {href:"/debts?tab=receive",label:"Cần nhận",active:tab==="receive"},
      {href:"/debts?tab=pending",label:"Chờ xác nhận",active:false},
    ]}/>
    <div className="space-y-2 py-2"><p className="text-muted-foreground">{tab==="pay"?"Cần trả":"Cần nhận"}</p>
      <p className={`app-money ${amountColor}`}>{vnd(total)}</p></div>
    <DebtPeopleList rows={people.map(p=>({key:p.id,name:p.name,context:p.groups.length===1?p.groups[0].groupName:p.groups.length+" nhóm",amountMinor:p.amountMinor,pendingMinor:p.pendingMinor,obligationCount:p.obligationCount,href:debtHref("/debts",{tab,person:p.id}),tone:tab}))}/>
    <GroupedList><NavigationRow href="/debts?tab=history" title="Lịch sử trả tiền"/></GroupedList>
  </main>;
}
