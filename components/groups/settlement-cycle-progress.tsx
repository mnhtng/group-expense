import type {CycleProgress} from "@/lib/settlement-cycles/reconciliation";
import {ActionLink} from "@/components/ui/app-screen";

const money=(v:string)=>new Intl.NumberFormat("vi-VN").format(BigInt(v))+" ₫";

export function SettlementCycleProgress({progress:p,base,userId,enabled,showAction=true}:{
  progress:CycleProgress;base:string;userId:string;enabled:boolean;showAction?:boolean;
}){
  const settled=p.totalObligations-p.blockedObligations;
  const percent=p.totalObligations===0?100:Math.floor(settled*100/p.totalObligations);
  const complete=p.completed;
  const personalDone=p.hasSnapshot&&p.personalDone;
  const pendingCount=Math.max(p.pendingRequests,p.pendingCycleRepayments);
  const hasPendingBilateral=p.proposals>0||p.pendingDetails.some(row=>row.kind==="bilateral");
  const hasPendingCash=BigInt(p.pendingOneWay)>0n;
  const blockers=[
    !p.hasSnapshot?"Thiếu số liệu đã chốt của kỳ.":null,
    p.blockedObligations>0?p.blockedObligations+" khoản nợ chưa hoàn tất.":null,
    p.missingBalances>0?p.missingBalances+" khoản nợ cần đối soát dữ liệu.":null,
    pendingCount>0?pendingCount+" yêu cầu thanh toán chờ xác nhận.":null,
    p.totalInvoices>p.completedInvoices?(p.totalInvoices-p.completedInvoices)+" hóa đơn chưa hoàn tất.":null,
    p.disputes>0?p.disputes+" trao đổi chưa giải quyết.":null,
    p.proposals>0?p.proposals+" đề xuất bù nợ đang chờ.":null,
  ].filter((v):v is string=>v!==null);
  const name=(id:string,n:string)=>id===userId?"Bạn":n;
  return <section aria-label="Tiến độ quyết toán" className="app-panel space-y-4">
    <div className="space-y-1">
      <h2 className="text-base font-semibold">Tiến độ quyết toán</h2>
      <p role="status" className={personalDone?"text-sm font-medium text-emerald-700 dark:text-emerald-300":"text-sm font-medium"}>
        {personalDone?"Bạn đã hoàn tất công nợ":"Bạn còn khoản cần xử lý hoặc xác nhận"}
      </p>
      <p className="app-caption">{complete?"Nhóm đã hoàn tất quyết toán.":personalDone?"Bạn không cần trả thêm. Nhóm vẫn chưa hoàn tất quyết toán.":"Nhóm chưa hoàn tất quyết toán."}</p>
    </div>
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>Khoản nợ đã xử lý</span><strong className="tabular-nums">{settled}/{p.totalObligations}</strong>
      </div>
      <progress aria-label="Tiến độ khoản nợ" max={100} value={percent} className="h-2 w-full overflow-hidden rounded-full accent-emerald-600"/>
      <p className="app-caption">Hóa đơn hoàn tất: {p.completedInvoices}/{p.totalInvoices}</p>
    </div>
    <dl className="grid grid-cols-2 gap-2">
      <div className="col-span-2 rounded-xl bg-secondary/60 p-3">
        <dt className="text-xs text-muted-foreground">Còn nợ trong kỳ</dt>
        <dd className="text-xl font-semibold tabular-nums break-words">{money(p.outstanding)}</dd>
      </div>
      <div className="min-w-0 rounded-xl bg-secondary/60 p-3">
        <dt className="text-xs text-muted-foreground">Đang chờ xác nhận tiền</dt>
        <dd className="text-sm font-semibold tabular-nums break-words">{money(p.pendingAmount)}</dd>
      </div>
      <div className="min-w-0 rounded-xl bg-secondary/60 p-3">
        <dt className="text-xs text-muted-foreground">Công nợ khả dụng (gốc)</dt>
        <dd className="text-sm font-semibold tabular-nums break-words">{money(p.available)}</dd>
      </div>
    </dl>
    {pendingCount>0&&<dl className="space-y-1 text-sm">
      <div className="flex flex-wrap justify-between gap-2"><dt>Tiền một chiều đang chờ</dt><dd className="tabular-nums">{money(p.pendingOneWay)}</dd></div>
      <div className="flex flex-wrap justify-between gap-2"><dt>Tiền chênh lệch bù nợ đang chờ</dt><dd className="tabular-nums">{money(p.pendingBilateral)}</dd></div>
      <div className="flex flex-wrap justify-between gap-2"><dt>Nợ gốc giữ chỗ cho thanh toán một chiều</dt><dd className="tabular-nums">{money((BigInt(p.outstanding)-BigInt(p.available)).toString())}</dd></div>
    </dl>}
    {hasPendingCash&&<p className="app-caption">Thanh toán một chiều đang chờ xác nhận giữ chỗ số tiền yêu cầu nhưng chưa làm giảm công nợ gốc.</p>}
    {hasPendingBilateral&&<p className="app-caption">Đề xuất bù nợ chưa làm giảm hoặc giữ chỗ công nợ gốc. Khi xác nhận, hệ thống kiểm tra lại số dư và ghi nhận bù trừ cùng tiền thực tế trong một giao dịch.</p>}
    {!complete&&<div className="space-y-2">
      <h3 className="text-sm font-semibold">Vì sao kỳ chưa đóng?</h3>
      {p.ready?<p className="app-caption">Đã đủ điều kiện đóng kỳ nhưng chưa có bản ghi hoàn tất. Cần kiểm tra cơ chế ghi nhận.</p>:
        blockers.length>0?<ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{blockers.map(v=><li key={v}>{v}</li>)}</ul>:
        <p className="app-caption">Còn điều kiện đối soát chưa đạt. Cần kiểm tra tổng kết kỳ.</p>}
      <p className="app-caption">{enabled?"Thanh toán theo kỳ đang hoạt động":"Thanh toán theo kỳ chưa hoạt động (Financial Engine)"}</p>
    </div>}
    {p.pairs.length>0&&<details className="rounded-xl border p-3">
      <summary className="cursor-pointer text-sm font-semibold">Các cặp còn công nợ ({p.pairs.length})</summary>
      <ul className="mt-3 divide-y">
        {p.pairs.map(pair=><li key={pair.debtorId+":"+pair.creditorId} className="space-y-1 py-2 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
            <span className="min-w-0 break-words">{name(pair.debtorId,pair.debtor)} → {name(pair.creditorId,pair.creditor)}</span>
            <strong className="tabular-nums">{money(pair.outstanding)}</strong>
          </div>
          <p className="app-caption">{BigInt(pair.pending)>0n?"Chờ xác nhận "+money(pair.pending)+" · ":""}{BigInt(pair.available)>0n?"Chưa xử lý "+money(pair.available):BigInt(pair.pending)>0n?"Không còn tiền khả dụng":"Cần đối soát"}</p>
        </li>)}
      </ul>
      <p className="mt-2 app-caption">Công nợ theo chiều gốc, chưa tự bù trừ giữa hai người.</p>
    </details>}
    {pendingCount>0&&<details className="rounded-xl border p-3">
      <summary className="cursor-pointer text-sm font-semibold">Thanh toán chờ xác nhận ({pendingCount})</summary>
      <ul className="mt-3 divide-y">
        {p.pendingDetails.map(row=><li key={row.kind+":"+row.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
            <span className="min-w-0 break-words">{row.debtor} {row.kind==="bilateral"&&row.amount==="0"?"↔":"→"} {row.creditor}</span>
            <strong className="tabular-nums">{money(row.amount)}</strong>
          </div>
          <p className="app-caption">{row.kind==="bilateral"?row.amount==="0"?"Bù trừ không chuyển tiền · ":"Bù nợ · ":"Thanh toán một chiều · "}{row.waitingForMe?"Đang chờ bạn xác nhận":"Chờ "+row.waitingFor+" xác nhận"}</p>
          <p className="app-caption">{row.kind==="bilateral"?"Yêu cầu bù nợ đang chờ chưa làm giảm công nợ gốc.":"Yêu cầu thanh toán đang chờ xác nhận chưa làm giảm công nợ gốc."}</p>
        </li>)}
      </ul>
      {p.pendingDetails.length<pendingCount&&<p className="mt-2 app-caption">Các yêu cầu khác chỉ hiển thị chi tiết cho người liên quan và người quản lý kỳ.</p>}
    </details>}
    {!complete&&showAction&&(!personalDone&&enabled?<ActionLink documentNavigation href={base+"?view=settle"}>Xử lý công nợ của tôi</ActionLink>:<ActionLink documentNavigation secondary href={base+"?view=check"}>Xem tổng kết kỳ</ActionLink>)}
  </section>;
}
