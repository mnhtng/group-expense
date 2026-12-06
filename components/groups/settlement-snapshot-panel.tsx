"use client";
import {useRef,useState} from "react";
import {formatDateDMY,formatDateTimeDMY} from "@/lib/date-format";
import type {EligibilityPreview,LockedSnapshot,SnapshotReviewDetails} from "@/lib/settlement-cycles/snapshot";

type Display=EligibilityPreview|LockedSnapshot;
const asVnd=(value:string)=>new Intl.NumberFormat("vi-VN")
  .format(BigInt(value))+"đ";

/** Review fingerprint is an explicit two-step authorization:
 * preview -> inspect -> lock the exact same data. Any intervening invoice
 * edit/confirmed cash/pending reservation MUST yield 409 on the server.
 */
function ReviewDetails({data}:{data:SnapshotReviewDetails}){
  const [expenseLimit,setExpenseLimit]=useState(20);
  const [pairLimit,setPairLimit]=useState(20);
  const [pairsOpen,setPairsOpen]=useState(false);
  const [expensesOpen,setExpensesOpen]=useState(false);
  return <div className="space-y-3">
    <section className="rounded-xl border p-3">
      <button type="button" aria-expanded={pairsOpen} onClick={()=>setPairsOpen(v=>!v)} className="min-h-11 w-full text-left font-semibold">Cặp công nợ ({data.pairs.length})</button>
      {pairsOpen&&<div>
      {data.pairs.length===0&&<p className="app-caption">Không có công nợ trong kỳ.</p>}
      {data.pairs.slice(0,pairLimit).map(p=><article key={p.lowId+":"+p.highId} className="border-t py-3 space-y-1">
        <p className="font-medium break-words">{p.lowName} ↔ {p.highName}</p>
        <dl className="text-xs space-y-1">
          <div className="flex flex-wrap justify-between gap-1"><dt>{p.lowName} → {p.highName}</dt><dd>{asVnd(p.lowOwesHigh)}</dd></div>
          <div className="flex flex-wrap justify-between gap-1"><dt>{p.highName} → {p.lowName}</dt><dd>{asVnd(p.highOwesLow)}</dd></div>
          {BigInt(p.pendingMinor)>0n&&<div className="flex flex-wrap justify-between gap-1"><dt>Chờ xác nhận</dt><dd>{asVnd(p.pendingMinor)}</dd></div>}
        </dl>
      </article>)}
      {pairLimit<data.pairs.length&&<button type="button" className="min-h-11 underline" onClick={()=>setPairLimit(n=>n+20)}>Xem thêm cặp ({Math.min(pairLimit,data.pairs.length)}/{data.pairs.length})</button>}
      <p className="app-caption">Số dư từng chiều trước khi bù trừ; không phải xác nhận giao dịch.</p>
      </div>}
    </section>
    <section className="rounded-xl border p-3">
      <button type="button" aria-expanded={expensesOpen} onClick={()=>setExpensesOpen(v=>!v)} className="min-h-11 w-full text-left font-semibold">Hóa đơn trong kỳ ({data.expenses.length})</button>
      {expensesOpen&&<div>
      {data.expenses.length===0&&<p className="app-caption">Không có hóa đơn trong kỳ.</p>}
      {data.expenses.slice(0,expenseLimit).map(e=><article key={e.id} className="border-t py-3 space-y-1">
        <p className="font-medium break-words">{e.title}</p>
        <p className="app-caption">{formatDateDMY(e.occurredOn)} · {e.payer} · {e.obligationCount} khoản nợ</p>
        <dl className="text-xs space-y-1">
          <div className="flex flex-wrap justify-between gap-1"><dt>Tổng hóa đơn</dt><dd>{asVnd(e.totalMinor)}</dd></div>
          <div className="flex flex-wrap justify-between gap-1"><dt>Còn nợ</dt><dd>{asVnd(e.outstandingMinor)}</dd></div>
        </dl>
      </article>)}
      {expenseLimit<data.expenses.length&&<button type="button" className="min-h-11 underline" onClick={()=>setExpenseLimit(n=>n+20)}>Xem thêm hóa đơn ({Math.min(expenseLimit,data.expenses.length)}/{data.expenses.length})</button>}
      </div>}
    </section>
  </div>;
}

export function SettlementSnapshotPanel({groupId,cycleId,version,draftRevision=0,canManage,
  locked}:{groupId:string;cycleId:string;version:number;draftRevision?:number;
    canManage:boolean;locked:boolean}) {
  const [data,setData]=useState<Display|null>(null);
  const [lateCount,setLateCount]=useState(0);
  const [engineEnabled,setEngineEnabled]=useState(false);
  const [previewRevision,setPreviewRevision]=useState(0);
  const [accepted,setAccepted]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const requestKey=useRef<string|null>(null);
  const url=`/api/groups/${groupId}/settlement-cycle/cycles/${cycleId}/snapshot`;

  async function getPreview(){
    if(busy)return;
    setBusy(true);setError("");setMessage("");setAccepted(false);setData(null);
    try{
      const response=await fetch(url,{credentials:"same-origin",cache:"no-store"});
      const body:unknown=await response.json().catch(()=>null);
      if(!response.ok) {
        const detail=body&&typeof body==="object"&&"error" in body&&
          typeof (body as {error?:unknown}).error==="string"
          ? (body as {error:string}).error:"Không đọc được dữ liệu kỳ.";
        throw Error(detail);
      }
      const value=body as {snapshot:Display|null;lateExpenseCount:number;financialEngineEnabled:boolean};
      setData(value.snapshot);setLateCount(value.lateExpenseCount);setEngineEnabled(value.financialEngineEnabled);setPreviewRevision(n=>n+1);
      requestKey.current=null;
      if(!value.snapshot)setMessage("Kỳ chưa sẵn sàng đối soát.");
    }catch(cause){setError(cause instanceof Error?cause.message:"Lỗi kết nối.");}
    finally{setBusy(false);}
  }

  async function lock(){
    if(busy||!canManage||!accepted||!data||data.state!=="review")return;
    setBusy(true);setError("");setMessage("");
    try{
      // Include synchronous WebCrypto errors in the normal error path.
      // Previously randomUUID() ran outside try, so a browser-side error
      // could leave the lock button busy without an alert or API request.
      if(!requestKey.current)requestKey.current=crypto.randomUUID();
      const response=await fetch(url,{
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({
          expectedVersion:version,expectedDraftRevision:draftRevision,requestKey:requestKey.current,
          expectedFingerprint:data.fingerprint,
        }),
      });
      const result:unknown=await response.json().catch(()=>null);
      if(!response.ok){
        const detail=result&&typeof result==="object"&&"error" in result&&
          typeof (result as {error?:unknown}).error==="string"
          ? (result as {error:string}).error:"Không khóa được snapshot.";
        if(response.status===409){
          setData(null);setAccepted(false);requestKey.current=null;
        }
        throw Error(detail);
      }
      setData((result as {snapshot:LockedSnapshot}).snapshot);
      setAccepted(false);requestKey.current=null;
      setMessage("Đã chốt số liệu.");
      // Read the committed snapshot and live ledger in a fresh document.
      window.location.replace(window.location.href);
    }catch(cause){setError(cause instanceof Error?cause.message:"Lỗi kết nối.");}
    finally{setBusy(false);}
  }

  return <div className="space-y-3 border-t pt-3 text-sm">
    <button type="button" disabled={busy} onClick={()=>void getPreview()}
      className="min-h-11 rounded-xl border px-3 py-2 font-medium disabled:opacity-50">
      {busy?"Đang xử lý...":locked?"Xem số liệu":"Kiểm tra số liệu"}
    </button>
    {data&&<div className="space-y-3 rounded-xl bg-secondary/60 p-3">
      <p className="font-semibold">
        {data.state==="locked"?"Số liệu đã chốt":"Chưa chốt"}
      </p>
      {data.state==="locked"&&<p className="app-caption">Bản chụp lúc chốt: {formatDateTimeDMY(data.sealedAt)}. Các số tiền dưới đây được giữ nguyên, không phản ánh thanh toán sau khi chốt. <a href={`/groups/${groupId}/cycles/${cycleId}?view=check`} className="underline">Xem công nợ hiện tại</a>.</p>}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <p>Khoản chi: <strong>{data.expenseCount}</strong></p>
        <p>Khoản nợ: <strong>{data.obligationCount}</strong></p>
        <p>Nợ gốc: <strong>{asVnd(data.originalMinor)}</strong></p>
        <p>Đã xác nhận tiền: <strong>{asVnd(data.confirmedCashMinor)}</strong></p>
        <p>Đang chờ xác nhận: <strong>{asVnd(data.pendingCashMinor)}</strong></p>
        <p>{data.state==="locked"?"Còn phải trả (lúc chốt)":"Còn phải trả"}: <strong>{asVnd(data.outstandingMinor)}</strong></p>
        <p>{data.state==="locked"?"Khả dụng (lúc chốt)":"Khả dụng"}: <strong>{asVnd(data.availableMinor)}</strong></p>
      </div>

      {data.state==="locked"&&
        <p className="text-xs">Khoản chi xuất hiện sau khóa cần điều chỉnh: <strong>{lateCount}</strong></p>}
      {data.state==="review"&&<>
        <p className="app-caption">Số liệu tạm tính. Nếu hóa đơn hoặc thanh toán thay đổi, cần kiểm tra lại trước khi chốt.</p>
        {BigInt(data.pendingCashMinor)>0n&&<p role="status" className="rounded-lg border p-2 text-xs">Có {asVnd(data.pendingCashMinor)} đang chờ xác nhận. Chốt kỳ không xác nhận các khoản tiền này.</p>}
        {!engineEnabled&&<p className="rounded-lg border p-2 text-xs">Thanh toán theo kỳ chưa hoạt động. Vẫn có thể chốt số liệu nếu được phép; thao tác tài chính mới phụ thuộc Financial Engine.</p>}
        {data.reviewDetails&&<ReviewDetails key={previewRevision} data={data.reviewDetails}/>}
        {canManage&&<details className="rounded-xl border p-3">
          <summary className="cursor-pointer font-medium py-2">Mã kiểm tra số liệu</summary>
          <p className="app-caption">Mã đối soát của tập dữ liệu hiện tại, dùng để phát hiện thay đổi trước khi chốt.</p>
          <code className="block break-all select-all text-xs">{data.fingerprint}</code>
        </details>}
      </>}
      {data.state==="review"&&canManage&&
        <>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" checked={accepted}
              onChange={e=>setAccepted(e.target.checked)}
              className="mt-0.5 size-4"/>
            <span>Tôi đã kiểm tra số liệu. Chốt sổ không xác nhận trả tiền.</span>
          </label>
          <p className="app-caption">Nếu đủ điều kiện và đã bật bù nợ, cặp chênh lệch 0đ có thể được hệ thống tất toán tự động.</p>
          <button type="button" disabled={!accepted||busy}
            onClick={()=>void lock()}
            className="min-h-11 rounded-xl bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-50">
            {busy?"Đang khóa...":"Chốt số liệu"}
          </button>
        </>}
    </div>}
    {message&&<p role="status" className="text-xs text-muted-foreground">{message}</p>}
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}
