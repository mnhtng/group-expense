import {notFound} from "next/navigation";
import {requireUser} from "@/lib/auth/session";
import {getGroupDetails} from "@/lib/groups/service";
import {getGroupFinancialReadAccess} from "@/lib/groups/financial-read";
import {listPersonalDebts,listGroupDebtPairs,listDebtPairPage,sumDebtAmounts} from "@/lib/debts/service";
import {groupDebtsByPerson,debtHref,debtPageNumber} from "@/lib/debts/people-ux";
import {DebtPeopleList,DebtPairItems,debtMoney as vnd} from "@/components/debts/debt-people-list";
import {ActionLink,EmptyState,GroupedList,NavigationRow,PageHeader,SegmentedNav} from "@/components/ui/app-screen";
export default async function GroupDebtsPage({params,searchParams}:{params:Promise<{groupId:string}>;searchParams:Promise<{tab?:string;person?:string;debtor?:string;creditor?:string;page?:string}>}){
  const {groupId}=await params,q=await searchParams,raw=q.tab;
  const user=await requireUser();
  const [group,access]=await Promise.all([getGroupDetails(groupId,user.id),getGroupFinancialReadAccess(groupId,user.id)]);
  if(!group||!access)notFound();
  const tab=raw==="receive"?"receive":raw==="all"&&access.canViewAll?"all":"pay";
  const base=`/groups/${groupId}`,root=base+"/debts",back=debtHref(root,{tab});
  const page=debtPageNumber(q.page),person=typeof q.person==="string"?q.person:undefined;
  const pairs=tab==="all"?await listGroupDebtPairs(groupId,user.id):null;
  if(tab==="all"&&!pairs)notFound();
  const people=tab==="all"?[]:groupDebtsByPerson(await listPersonalDebts(user.id,groupId),tab);
  const selected=tab==="all"?pairs?.find(p=>p.debtorId===q.debtor&&p.creditorId===q.creditor):people.find(p=>p.id===person);
  const wantsDetail=tab==="all"?typeof q.debtor==="string"&&typeof q.creditor==="string":Boolean(person);
  if(wantsDetail){
    if(!selected)return <main className="app-page space-y-6"><PageHeader title="Công nợ" backHref={back}/><EmptyState>Không còn khoản nợ trong phạm vi này.</EmptyState><GroupedList><NavigationRow href={base+"/settlements"+(tab==="all"?"?scope=all":"")} title="Lịch sử trả tiền"/></GroupedList></main>;
    const debtorId="debtorId" in selected?selected.debtorId:tab==="pay"?user.id:selected.id;
    const creditorId="creditorId" in selected?selected.creditorId:tab==="pay"?selected.id:user.id;
    const name="debtorName" in selected?selected.debtorName+" trả "+selected.creditorName:selected.name;
    const result=await listDebtPairPage(user.id,debtorId,creditorId,groupId,page);
    const personal=debtorId===user.id||creditorId===user.id;
    const direction=debtorId===user.id?"pay":"receive";
    const other=debtorId===user.id?creditorId:debtorId;
    const color=personal?(direction==="pay"?"text-money-out":"text-money-in"):"text-foreground";
    return <main className="app-page space-y-6">
      <PageHeader title={name} context={group.name} backHref={back} backLabel="Công nợ"/>
      <div className="space-y-1"><p className="text-muted-foreground">{personal?(direction==="pay"?"Bạn cần trả":"Bạn cần nhận"):"Còn nợ"}</p><p className={`app-money ${color}`}>{vnd(selected.amountMinor)}</p><p className="app-caption">{selected.obligationCount} khoản</p>{BigInt(selected.pendingMinor)>0n&&<p className="app-caption">Chờ xác nhận: {vnd(selected.pendingMinor)} (chưa trừ khỏi công nợ)</p>}</div>
      {personal&&BigInt(selected.availableMinor)>0n&&<ActionLink href={debtHref(base+"/settlements/new",{debtor:debtorId,creditor:creditorId})}>Thanh toán</ActionLink>}
      <DebtPairItems items={result.items} viewerId={user.id} showGroup={false} page={page} hasNext={result.hasNext} href={n=>debtHref(root,tab==="all"?{tab,debtor:debtorId,creditor:creditorId,page:n}:{tab,person,page:n})}/>
      <GroupedList><NavigationRow href={personal?debtHref("/debts",{tab:"history",person:other,direction,group:groupId}):base+"/settlements?scope=all"} title={personal?"Lịch sử trả tiền":"Lịch sử trả tiền cả nhóm"}/></GroupedList>
    </main>;
  }
  const total=tab==="all"?sumDebtAmounts(pairs??[]):sumDebtAmounts(people);
  return <main className="app-page space-y-6">
    <PageHeader title="Công nợ" context={group.name} backHref={base} backLabel="Nhóm" action={<ActionLink href={base+"/settlements/new"}>Trả tiền</ActionLink>}/>
    <SegmentedNav label="Loại công nợ" items={[
      {href:root,label:"Cần trả",active:tab==="pay"},
      {href:root+"?tab=receive",label:"Cần nhận",active:tab==="receive"},
      ...(access.canViewAll?[{href:root+"?tab=all",label:"Cả nhóm",active:tab==="all"}]:[]),
    ]}/>
    <div className="space-y-2 py-2"><p className="text-muted-foreground">{tab==="pay"?"Cần trả":tab==="receive"?"Cần nhận":"Còn nợ trong nhóm"}</p>
      <p className={`app-money ${tab==="pay"?"text-money-out":tab==="receive"?"text-money-in":""}`}>{vnd(total)}</p></div>
    <DebtPeopleList rows={tab==="all"?(pairs??[]).map(p=>({key:p.debtorId+":"+p.creditorId,name:p.debtorName+" trả "+p.creditorName,amountMinor:p.amountMinor,pendingMinor:p.pendingMinor,obligationCount:p.obligationCount,href:debtHref(root,{tab,debtor:p.debtorId,creditor:p.creditorId}),tone:"neutral" as const})):people.map(p=>({key:p.id,name:p.name,amountMinor:p.amountMinor,pendingMinor:p.pendingMinor,obligationCount:p.obligationCount,href:debtHref(root,{tab,person:p.id}),tone:tab==="receive"?"receive" as const:"pay" as const}))}/>
    <GroupedList><NavigationRow href={base+"/settlements"+(tab==="all"?"?scope=all":"")} title="Lịch sử trả tiền"/></GroupedList>
  </main>;
}
