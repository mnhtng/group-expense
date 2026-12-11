import {AppIcon} from "@/components/ui/app-icon";
import {createHash} from "node:crypto";
import {notFound} from "next/navigation";
import {requireUser} from "@/lib/auth/session";
import {getMemberRole,getGroupDetails,listMembers} from "@/lib/groups/service";
import {getGroupFinancialReadAccess} from "@/lib/groups/financial-read";
import {getSettlementSettings} from "@/lib/settlement-cycles/settings";
import {getSettlementCycleById} from "@/lib/settlement-cycles/lifecycle";
import {readCycleSources} from "@/lib/settlement-cycles/ui-read";
import {readCycleProgress} from "@/lib/settlement-cycles/reconciliation";
import {AutomaticZeroReconciliation} from "@/components/groups/automatic-zero-reconciliation";
import {ManagedCyclePairs,ManagedCycleCash} from "@/components/groups/managed-cycle-pairs";
import {listCycleBatchRepayments} from "@/lib/settlement-cycles/repayments";
import {SettlementCycleProgress} from "@/components/groups/settlement-cycle-progress";
import {formatDateDMY,formatDateTimeDMY} from "@/lib/date-format";
import {addCalendarDays} from "@/lib/settlement-cycles/calendar";
import {SettlementSnapshotPanel} from "@/components/groups/settlement-snapshot-panel";
import {SettlementCycleFinancePanel} from "@/components/groups/settlement-cycle-finance-panel";
import {SettlementLateInvoicePanel} from "@/components/groups/settlement-late-invoice-panel";
import {SettlementCycleSourceList} from "@/components/groups/settlement-cycle-source-list";
import {SettlementCycleOpsPanel} from "@/components/groups/settlement-cycle-ops-panel";
import {ActionLink,GroupedList,NavigationRow,PageHeader,SegmentedNav,CycleViewLink} from "@/components/ui/app-screen";
const titles={overview:"Quyết toán",progress:"Tiến độ quyết toán",sources:"Khoản trong kỳ",settle:"Thanh toán",check:"Kiểm tra & trao đổi",snapshot:"Số liệu đã chốt",late:"Khoản nhập muộn"};
export default async function CycleDetailPage({params,searchParams}:{
  params:Promise<{groupId:string;cycleId:string}>;searchParams:Promise<{page?:string;view?:string;mode?:string;panel?:string;scope?:string}>;
}){
  const {groupId,cycleId}=await params,q=await searchParams;
  const view=(q.view&&Object.hasOwn(titles,q.view)?q.view:q.page?"sources":"overview") as keyof typeof titles;
  const n=Number(q.page??1),page=Number.isSafeInteger(n)&&n>0&&n<=100000?n:1;
  const user=await requireUser();if(!await getMemberRole(groupId,user.id))notFound();
  const [group,members,settings,selected]=await Promise.all([getGroupDetails(groupId,user.id),listMembers(groupId,user.id),getSettlementSettings(groupId,user.id),getSettlementCycleById(groupId,cycleId,user.id)]);
  if(!group||!selected)notFound();
  const locked=selected.state==="locked",base=`/groups/${groupId}/cycles/${cycleId}`;
  if(!locked&&!settings.canManage)notFound();
  if((view==="snapshot"||view==="late")&&!settings.canManage)notFound();
  if(view==="progress"&&!locked)notFound();
  const source=locked&&["sources","check"].includes(view)?await readCycleSources(groupId,selected,user.id,page):null;
  const progress=locked&&(["overview","progress"].includes(view)||(view==="settle"&&!selected.settlementCompletedAt))
    ?await readCycleProgress(groupId,cycleId,user.id,view==="progress").catch(()=>null):null;
  const people=members.filter(x=>x.id!==user.id).map(x=>({id:x.id,name:x.name}));
  const me=members.find(x=>x.id===user.id)?.name??"Bạn";
  const mode=q.mode==="cash"?"cash":"bilateral";
  const groupScope=settings.canManage&&q.scope==="all";
  const settleBase=base+"?view=settle";
  const modeBase=settleBase+(mode==="cash"?"&mode=cash":"");
  const scopeSuffix=groupScope?"&scope=all":"";
  const managedCash=locked&&view==="settle"&&!selected.settlementCompletedAt&&mode==="cash"&&groupScope
    ?await listCycleBatchRepayments(groupId,cycleId,user.id).catch(()=>null):null;
  const groupHistoryAccess=groupScope&&mode==="cash"?await getGroupFinancialReadAccess(groupId,user.id):null;
  const panel=q.panel==="disputes"||q.panel==="history"?q.panel:"report";
  return <main className="app-page space-y-6">
    <PageHeader title={!settings.canManage&&view==="sources"?"Khoản của tôi":titles[view]} context={group.name} backHref={view==="overview"?`/groups/${groupId}/cycles?tab=${selected.settlementCompletedAt?"completed":"active"}`:base} backLabel={view==="overview"?"Các kỳ":"Quyết toán"}/>
    <div className="space-y-1"><p className="font-medium">{formatDateDMY(selected.periodStart)} – {formatDateDMY(addCalendarDays(selected.periodEnd,-1))}</p>
      <p className="app-caption">{selected.settlementCompletedAt?"Hoàn tất quyết toán":locked?"Đã chốt số liệu":selected.state==="review"?"Chờ kiểm tra":"Đang mở"}</p></div>
    {locked&&view==="settle"&&!selected.settlementCompletedAt&&!settings.effectiveEnabled&&<p className="app-caption">Chưa thể thanh toán theo kỳ. Vui lòng liên hệ người quản lý nhóm.</p>}
    {locked&&!selected.settlementCompletedAt&&settings.effectiveEnabled&&
      <AutomaticZeroReconciliation key={cycleId} groupId={groupId} cycleId={cycleId}/>}
    {view==="overview"&&<>
      {locked?<>
        {selected.settlementCompletedAt&&<section
          aria-label="Kỳ đã hoàn tất" className="app-panel space-y-3">
          <p className="flex items-center gap-2 text-lg font-semibold"><AppIcon name="checkCircle" size={20}/>Đã quyết toán xong!</p>
          <p className="app-caption">
            Các khoản nợ đã được xử lý và không còn thanh toán chờ xác nhận.
          </p>
          <p className="app-caption">
            Hoàn tất lúc {formatDateTimeDMY(selected.settlementCompletedAt)}
          </p>
          <ActionLink documentNavigation href={base+"?view=check"}>{settings.canManage?"Xem tổng kết kỳ":"Xem tổng kết của tôi"}</ActionLink>
        </section>}
        {!selected.settlementCompletedAt&&(progress?<div className="space-y-1">
          <p role="status" className={progress.hasSnapshot&&progress.personalDone?"text-sm font-medium text-emerald-700 dark:text-emerald-300":"text-sm font-medium"}>
            {progress.hasSnapshot&&progress.personalDone?"Bạn đã hoàn tất công nợ":progress.personalWaitingForMe>0?"Có "+progress.personalWaitingForMe+" yêu cầu chờ bạn xác nhận":"Bạn còn khoản cần xử lý"}
          </p>
          {progress.hasSnapshot&&progress.personalDone&&<p className="app-caption">Nhóm chưa hoàn tất quyết toán.</p>}
        </div>:<p role="alert" className="app-caption">Chưa tải được công nợ của bạn. Hãy tải lại trang.</p>)}
        <GroupedList>
          {!selected.settlementCompletedAt&&
            <NavigationRow documentNavigation href={base+"?view=settle"} title="Thanh toán" icon="wallet"/>}
          <NavigationRow documentNavigation href={base+"?view=sources"} title={settings.canManage?"Khoản trong kỳ":"Khoản của tôi"} icon="groups"/>
          <NavigationRow documentNavigation href={base+"?view=progress"} title={settings.canManage?"Tiến độ quyết toán":"Xem tiến độ"} value={selected.settlementCompletedAt?"Hoàn tất":progress?.hasSnapshot&&progress.personalDone?"Cá nhân đã xong":undefined} icon="calendar"/>
          <NavigationRow documentNavigation href={base+"?view=check&panel=disputes"} title="Trao đổi về khoản nợ" icon="bell"/>
          <NavigationRow documentNavigation href={base+"?view=check"} title={settings.canManage?"Tổng kết & lịch sử":"Tổng kết của tôi"} icon="calendar"/>
          {settings.canManage&&<NavigationRow documentNavigation href={base+"?view=snapshot"} title="Số liệu lúc chốt"/>}
          {settings.canManage&&<NavigationRow documentNavigation href={base+"?view=late"} title="Khoản nhập muộn"/>}
        </GroupedList>
      </>:selected.state==="review"?<section className="app-panel space-y-4">
        <h2 className="text-xl font-semibold">Kiểm tra số liệu</h2>
        <p className="app-caption">
          {!settings.requestedEnabled
            ?"Quyết toán đang tắt. Chủ nhóm hoặc người quản lý cần bật lại trong Cài đặt quyết toán."
            :settings.canManage
              ?"Kiểm tra và chốt số liệu để mở Bù nợ và Trả tiền theo kỳ."
              :"Chờ chủ nhóm hoặc người quản lý chốt số liệu để mở Bù nợ và Trả tiền theo kỳ."}
        </p>
        {settings.canManage&&<SettlementSnapshotPanel key={selected.id+"-"+selected.draftRevision} groupId={groupId} cycleId={cycleId} version={selected.version} draftRevision={selected.draftRevision} canManage={settings.canManage&&settings.requestedEnabled} locked={false}/>}
      </section>:<section className="app-panel space-y-3">
        <p className="app-caption">Kỳ đang mở. Bù nợ và Trả tiền theo kỳ chỉ mở sau khi kỳ được kiểm tra và chốt số liệu.</p>
        <ActionLink href={`/groups/${groupId}`}>Xem khoản chi</ActionLink>
      </section>}
      {settings.canManage&&!selected.settlementCompletedAt&&<ActionLink secondary href={`/groups/${groupId}/manage?section=periods#cycle-${cycleId}`}>
        {locked?"Quản lý kỳ":selected.source==="manual"?"Sửa hoặc xóa kỳ":"Hủy kỳ chưa chốt"}
      </ActionLink>}
    </>}
    {locked&&view==="progress"&&(progress?<SettlementCycleProgress progress={progress} base={base} userId={user.id} enabled={settings.effectiveEnabled} canManage={settings.canManage}/>:<p role="alert">Chưa tải được tiến độ. Hãy tải lại trang.</p>)}
    {locked&&view==="sources"&&source&&<SettlementCycleSourceList groupId={groupId} cycleId={cycleId} source={source} canManage={settings.canManage} members={[...people,{id:user.id,name:me}]}/>}
    {locked&&view==="settle"&&selected.settlementCompletedAt&&
      <section aria-label="Kỳ đã hoàn tất" className="app-panel space-y-3">
        <p className="flex items-center gap-2 text-lg font-semibold"><AppIcon name="checkCircle" size={20}/>Đã quyết toán xong!</p>
        <p className="app-caption">Không còn nợ hoặc khoản tiền chờ xác nhận trong kỳ.</p>
        <ActionLink documentNavigation href={base+"?view=check"}>{settings.canManage?"Xem tổng kết kỳ":"Xem tổng kết của tôi"}</ActionLink>
      </section>}
    {locked&&view==="settle"&&!selected.settlementCompletedAt&&<>
      <SegmentedNav documentNavigation label="Cách trả nợ" items={[{href:settleBase+scopeSuffix,label:"Bù nợ",active:mode==="bilateral"},{href:settleBase+"&mode=cash"+scopeSuffix,label:"Trả tiền",active:mode==="cash"}]}/>
      {settings.canManage&&<SegmentedNav documentNavigation label={mode==="cash"?"Phạm vi trả tiền":"Phạm vi bù nợ"} items={[{href:modeBase,label:"Của tôi",active:!groupScope},{href:modeBase+"&scope=all",label:"Toàn nhóm",active:groupScope}]}/>}
      {groupScope?(mode==="cash"?(managedCash?<ManagedCycleCash pairs={managedCash.pairs} pending={progress?.pendingDetails.filter(row=>row.kind==="cash")??null} members={members.map(x=>({id:x.id,name:x.name}))} historyHref={groupHistoryAccess?.canViewAll?`/groups/${groupId}/settlements?scope=all`:undefined}/>:<p role="alert">Không tải được khoản trả tiền toàn nhóm.</p>):progress?<ManagedCyclePairs pairs={progress.managedPairs}/>:<p role="alert">Không tải được công nợ toàn nhóm.</p>):<SettlementCycleFinancePanel groupId={groupId} cycleId={cycleId} currentUserId={user.id} currentUserName={me} counterparts={people} serverRevision={createHash("sha256").update(JSON.stringify({progress,enabled:settings.effectiveEnabled})).digest("hex")}
        requestedEnabled={settings.requestedEnabled} bilateralEnabled={settings.requestedBilateralNetting} financialEngineEnabled={settings.effectiveEnabled} mode={mode}/>}
    </>}
    {locked&&view==="check"&&source&&<>
      <SegmentedNav documentNavigation label="Kiểm tra kỳ" items={[{href:base+"?view=check",label:settings.canManage?"Tổng kết":"Của tôi",active:panel==="report"},{href:base+"?view=check&panel=disputes",label:"Trao đổi",active:panel==="disputes"},{href:base+"?view=check&panel=history",label:"Lịch sử",active:panel==="history"}]}/>
      <SettlementCycleOpsPanel groupId={groupId} cycleId={cycleId} userId={user.id} visibleSources={source.lines} members={[...people,{id:user.id,name:me}]} view={panel}/>
      {panel==="disputes"&&source.totalPages>1&&<nav aria-label="Trang khoản nợ" className="flex flex-wrap items-center justify-between gap-3">
        <span className="app-caption">Trang {source.page}/{source.totalPages}</span>
        <div className="flex gap-2">
          {source.page>1&&<CycleViewLink className="app-action app-action-secondary" href={`${base}?view=check&panel=disputes&page=${source.page-1}`}>Trước</CycleViewLink>}
          {source.page<source.totalPages&&<CycleViewLink className="app-action app-action-secondary" href={`${base}?view=check&panel=disputes&page=${source.page+1}`}>Tiếp</CycleViewLink>}
        </div>
      </nav>}
    </>}
    {locked&&view==="snapshot"&&<section className="app-panel"><SettlementSnapshotPanel groupId={groupId} cycleId={cycleId} version={selected.version} canManage={false} locked/></section>}
    {locked&&view==="late"&&settings.canManage&&<SettlementLateInvoicePanel groupId={groupId} originCycleId={cycleId} canManage requestedEnabled={settings.requestedEnabled}/>}
  </main>;
}
