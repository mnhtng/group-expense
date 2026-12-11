import type {ManagedCyclePair,CyclePendingDetail} from "@/lib/settlement-cycles/reconciliation";
import type {BatchPairPreview} from "@/lib/settlement-cycles/repayments";
import Link from "next/link";

const money=(value:string)=>new Intl.NumberFormat("vi-VN").format(BigInt(value))+" ₫";

export function ManagedCyclePairs({pairs}:{pairs:ManagedCyclePair[]}){
  return <section aria-label="Công nợ toàn nhóm" className="app-panel space-y-3">
    <h2 className="text-base font-semibold">Công nợ toàn nhóm</h2>
    <p className="app-caption">Chỉ xem và đối soát. Không xác nhận thay thành viên.</p>
    {pairs.length===0&&<p className="app-caption">Không có cặp công nợ trong kỳ.</p>}
    {pairs.map(pair=><article key={pair.lowId+":"+pair.highId} className="rounded-xl border p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm break-words">{pair.lowName} ↔ {pair.highName}</strong>
        {pair.blocked===0&&pair.pendingCount===0?<span className="text-sm text-emerald-700 dark:text-emerald-300">Hoàn tất</span>:
          <span className="text-sm text-muted-foreground">{pair.pendingCount>0?"Chờ xác nhận":"Còn công nợ"}</span>}
      </div>
      <dl className="space-y-1 text-sm">
        <div className="flex flex-wrap justify-between gap-x-2"><dt>{pair.lowName} → {pair.highName}</dt><dd>{money(pair.lowOwesHigh)}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-2"><dt>{pair.highName} → {pair.lowName}</dt><dd>{money(pair.highOwesLow)}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-2"><dt>Tiền đã trả</dt><dd>{money(pair.cashPaid)}</dd></div>
        <div className="flex flex-wrap justify-between gap-x-2"><dt>Đã bù trừ (cả hai chiều)</dt><dd>{money(pair.setoffAllocated)}</dd></div>
        {pair.pendingCount>0&&<div className="flex flex-wrap justify-between gap-x-2"><dt>Tiền chờ xác nhận ({pair.pendingCount})</dt><dd>{money(pair.pendingCash)}</dd></div>}
      </dl>
    </article>)}
  </section>;
}


/** Read-only manager view: never renders payment mutation controls. */
export function ManagedCycleCash({pairs,pending,members,historyHref}:{
  pairs:BatchPairPreview[];pending:CyclePendingDetail[]|null;
  members:{id:string;name:string}[];historyHref?:string;
}){
  const name=(id:string)=>members.find(m=>m.id===id)?.name??"Thành viên";
  return <section aria-label="Trả tiền toàn nhóm" className="app-panel space-y-4">
    <h2 className="text-base font-semibold">Trả tiền toàn nhóm</h2>
    <p className="app-caption">Chỉ xem và đối soát. Không xác nhận thay thành viên.</p>
    <h3 className="text-sm font-semibold">Khoản còn có thể trả</h3>
    {pairs.length===0&&<p className="app-caption">Không còn khoản khả dụng để trả trong kỳ.</p>}
    {pairs.map(p=><article key={p.debtorId+":"+p.creditorId} className="space-y-2 rounded-2xl border p-3">
      <p className="font-semibold break-words">{name(p.debtorId)} → {name(p.creditorId)}</p>
      <strong className="block text-lg tabular-nums break-words">{money(p.availableMinor)}</strong>
      <p className="app-caption">{p.allocationCount} khoản</p>
      {BigInt(p.pendingMinor)>0n&&<p className="app-caption">Đang chờ: {money(p.pendingMinor)}</p>}
    </article>)}
    <h3 className="text-sm font-semibold">Chờ xác nhận trả tiền</h3>
    {pending===null?<p role="alert" className="app-caption">Không tải được khoản chờ xác nhận. Hãy tải lại trang.</p>:pending.length===0?
      <p className="app-caption">Không có khoản trả tiền đang chờ xác nhận.</p>:
      pending.map(p=><article key={p.id} className="space-y-1 rounded-2xl border p-3">
        <p className="font-medium break-words">{p.debtor} → {p.creditor}</p>
        <strong className="block tabular-nums break-words">{money(p.amount)}</strong>
        <p className="app-caption">{p.waitingForMe?"Chờ bạn xác nhận trong mục Của tôi":"Chờ "+p.waitingFor+" xác nhận"}</p>
      </article>)}
    {historyHref&&<Link href={historyHref} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">Lịch sử trả tiền của nhóm</Link>}
  </section>;
}
