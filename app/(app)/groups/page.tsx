import {listGroups} from "@/lib/groups/service";
import {listPersonalDebts} from "@/lib/debts/service";
import {groupPersonalDebtSummary} from "@/lib/expenses/display-ux";
import {requireUser} from "@/lib/auth/session";
import {ActionLink,AppIcon,EmptyState,GroupedList,PageHeader} from "@/components/ui/app-screen";
import Link from "next/link";
const vnd=(v:bigint)=>new Intl.NumberFormat("vi-VN").format(v)+" ₫";

export default async function GroupsPage(){
  const user=await requireUser();
  const [groups,debts]=await Promise.all([listGroups(user.id),listPersonalDebts(user.id)]);
  const balances=groupPersonalDebtSummary(debts);
  return <main className="app-page space-y-6">
    <PageHeader title="Nhóm của tôi" action={<ActionLink href="/groups/new"><AppIcon name="add"/>Tạo nhóm</ActionLink>}/>
    {groups.length===0?<EmptyState>Bạn chưa có nhóm nào.</EmptyState>:
      <GroupedList label="Nhóm của bạn">
        {groups.map(group=>{const money=balances.get(group.id);return <Link key={group.id} href={`/groups/${group.id}`} className="app-list-row">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-secondary text-xl font-semibold" aria-hidden="true">
            {group.name.trim().charAt(0).toLocaleUpperCase("vi-VN")}
          </span>
          <span className="min-w-0 flex-1"><strong className="block truncate text-lg">{group.name}</strong>
            <span className="app-caption">{group.role==="owner"?"Trưởng nhóm":group.role==="admin"?"Quản trị viên":"Thành viên"}</span>
          </span>
          <span className="min-w-0 max-w-[48%] text-right text-sm tabular-nums [overflow-wrap:anywhere]">
            {money&&money.pay>0n&&<span className="block text-money-out"><span className="app-caption">Cần trả </span>{vnd(money.pay)}</span>}
            {money&&money.receive>0n&&<span className="block text-money-in"><span className="app-caption">Cần nhận </span>{vnd(money.receive)}</span>}
            {(!money||(money.pay===0n&&money.receive===0n))&&<span className="app-caption">Bạn không còn công nợ</span>}
          </span><AppIcon name="next" size={20} className="text-muted-foreground"/>
        </Link>})}
      </GroupedList>}
  </main>;
}
