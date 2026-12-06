import type {ManagedCyclePair} from "@/lib/settlement-cycles/reconciliation";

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
