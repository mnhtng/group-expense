import {PageHeader} from "@/components/ui/app-screen";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getGroupDetails } from "@/lib/groups/service";
import { listGroupDebts,listDebtPairPage } from "@/lib/debts/service";
import {DebtPagination} from "@/components/debts/debt-people-list";
import {debtHref,debtPageNumber} from "@/lib/debts/people-ux";
import { BatchSettlementForm } from "@/components/settlements/batch-settlement-form";

export default async function NewSettlementPage({params,searchParams}:{params:Promise<{groupId:string}>;searchParams:Promise<{debtor?:string;creditor?:string;page?:string}>}){
  const {groupId}=await params;
  const user=await requireUser();
  const q=await searchParams,debtor=typeof q.debtor==="string"?q.debtor:undefined,creditor=typeof q.creditor==="string"?q.creditor:undefined;
  const page=debtPageNumber(q.page);
  const group=await getGroupDetails(groupId,user.id);
  if(!group)notFound();
  if((debtor!==undefined||creditor!==undefined)&&(!debtor||!creditor||debtor===creditor||![debtor,creditor].includes(user.id)))notFound();
  const scoped=debtor&&creditor?await listDebtPairPage(user.id,debtor,creditor,groupId,page):null;
  const debts=scoped?scoped.items:await listGroupDebts(groupId,user.id,true);
  if(!debts)notFound();
  const pairs=new Map<string,{key:string;label:string;debts:typeof debts}>();
  for(const debt of debts){
    if(![debt.creditorId,debt.debtorId].includes(user.id) || BigInt(debt.availableMinor)<=0n)continue;
    const key=`${debt.debtorId}:${debt.creditorId}`;
    let pair=pairs.get(key);
    if(!pair){
      pair={key,label:`${debt.debtorName} trả ${debt.creditorName}`,debts:[]};
      pairs.set(key,pair);
    }
    pair.debts.push(debt);
  }
  return <main className="app-page space-y-5">
    <PageHeader title="Trả tiền" context={group.name} backHref={`/groups/${groupId}/debts`} backLabel="Công nợ"/>
    {scoped&&<p className="app-caption">Chọn tối đa 50 khoản trong một lần thanh toán. Khi chuyển trang, các lựa chọn chưa gửi sẽ không được giữ.</p>}
    {scoped&&<DebtPagination page={page} hasNext={scoped.hasNext} href={n=>debtHref(`/groups/${groupId}/settlements/new`,{debtor,creditor,page:n})}/>}
    <BatchSettlementForm key={scoped?`${debtor}:${creditor}:${page}`:"all"} groupId={groupId} pairs={[...pairs.values()]}/>
  </main>;
}
