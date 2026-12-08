"use client";
import {AppIcon} from "@/components/ui/app-icon";

import {useEffect,useRef,useState,useTransition} from "react";
import {useRouter} from "next/navigation";
import {DateDMYInput} from "@/components/ui/date-dmy-input";
import {formatDateDMY,formatDateTimeDMY} from "@/lib/date-format";
import {
  addCalendarDays,currentLocalDate,
} from "@/lib/settlement-cycles/calendar";
import type {ScheduleView} from "@/lib/settlement-cycles/schedule";
import type {CycleRecord} from "@/lib/settlement-cycles/lifecycle";
import {SettlementSnapshotPanel} from "@/components/groups/settlement-snapshot-panel";

/** SC-003 metadata-only controls; not a cash/settlement or completion UI. */
export function SettlementCycleLifecyclePanel({groupId,requestedEnabled,
  schedule,cycles:initialCycles,renderedAt}:{
  groupId:string;requestedEnabled:boolean;
  schedule:ScheduleView;cycles:CycleRecord[];renderedAt:string;
}) {
  const router=useRouter();
  const [refreshing,startTransition]=useTransition();
  const mutation=useRef(false);
  const baseRevision=JSON.stringify(initialCycles);
  const [listOverride,setListOverride]=useState<{base:string;cycles:CycleRecord[]}|null>(null);
  const cycles=listOverride?.base===baseRevision?listOverride.cycles:initialCycles;
  const activeCycles=cycles.filter(c=>!c.settlementCompletedAt);
  const active=schedule.current;
  const today=(()=>{
    try{return currentLocalDate(active?.timeZone??"Asia/Ho_Chi_Minh");}
    catch{return "";}
  })();
  // Cancelled scheduled slots are explicit manager-approved exceptions to
  // recurring dates. Keep the user-facing form date-only for both cases.
  const manualWindows=[...schedule.manualWindows,
    ...schedule.replacementWindows].sort((a,b)=>
    a.startDate.localeCompare(b.startDate));
  // Default to the latest unfilled day in the most recent historic manual
  // segment. A weekly schedule may still be active after this window ends.
  const guessStart=(index:number)=>{
    const window=manualWindows[index];
    if(!window)return today;
    const lastEnd=cycles
      .filter(c=>c.periodEnd>window.startDate&&
        (!window.endDateExclusive||c.periodEnd<=window.endDateExclusive))
      .map(c=>c.periodEnd).sort().at(-1);
    const earliest=lastEnd??window.startDate;
    const candidate=!window.endDateExclusive&&today>earliest?today:earliest;
    return candidate<=today&&(!window.endDateExclusive||candidate<window.endDateExclusive)?candidate:"";
  };
  const [start,setStart]=useState(()=>guessStart(Math.max(0,manualWindows.length-1)));
  const [end,setEnd]=useState(()=>start?addCalendarDays(start,1):"");
  const formRef=useRef<HTMLDivElement>(null);
  const [formOpen,setFormOpen]=useState(false);
  const [formRevision,setFormRevision]=useState(0);
  useEffect(()=>{
    const reveal=()=>{
      if(window.location.hash==="#manual-cycle-form"&&formRef.current){
        setFormOpen(true);
        formRef.current.scrollIntoView({block:"start"});
      }
    };
    const frame=requestAnimationFrame(reveal);
    window.addEventListener("hashchange",reveal);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener("hashchange",reveal);};
  },[]);
  const keyRef=useRef<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [needsSync,setNeedsSync]=useState(false);
  const [editing,setEditing]=useState<{id:string;start:string;end:string}|null>(null);
  const [confirmCancel,setConfirmCancel]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");

  const root=`/api/groups/${groupId}/settlement-cycle/cycles`;
  const manualActive=active?.frequency==="manual";
  const canCreateManual=manualWindows.length>0;
  // The user chooses dates, not a persisted schedule revision.
  // Derive the matching historic MANUAL window from the start date; the server
  // independently enforces the same boundaries and rejects overlapping cycles.
  const matchingWindow=manualWindows.find(window=>start>=window.startDate&&
    (!window.endDateExclusive||start<window.endDateExclusive));
  const validManualRange=Boolean(matchingWindow&&start&&end&&start<end&&
    (!matchingWindow.endDateExclusive||end<=matchingWindow.endDateExclusive)&&
    start<=today&&!cycles.some(c=>start<c.periodEnd&&end>c.periodStart));
  async function synchronizeList(){
    const result=await fetch(root,{credentials:"same-origin",cache:"no-store"});
    if(!result.ok)throw Error("Đã lưu thay đổi nhưng chưa tải được danh sách kỳ. Hãy thử tải lại danh sách.");
    const data=await result.json();
    if(!Array.isArray(data.cycles))throw Error("Không nhận được danh sách kỳ hợp lệ.");
    setListOverride({base:baseRevision,cycles:data.cycles});
    setNeedsSync(false);
    startTransition(()=>router.refresh());
  }
  function editStart(value:string) {setStart(value);keyRef.current=null;}
  // Date input is inclusive for people; API and DB remain half-open [start,end).
  function editEnd(value:string) {setEnd(value?addCalendarDays(value,1):"");keyRef.current=null;}
  async function call(url:string,body:Record<string,unknown>){
    if(busy||refreshing||needsSync||mutation.current)return;
    mutation.current=true;
    setBusy(true);setError("");setMessage("");
    try{
      const response=await fetch(url,{
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"content-type":"application/json"},body:JSON.stringify(body),
      });
      const payload:unknown=await response.json().catch(()=>null);
      if(!response.ok) {
        const reason=payload&&typeof payload==="object"&&"error" in payload
          &&typeof (payload as {error?:unknown}).error==="string"
          ? (payload as {error:string}).error:"Không xử lý được kỳ quyết toán.";
        throw Error(reason);
      }
      if(payload&&typeof payload==="object"&&"created" in payload){
        const result=payload as {created:number;reviewed:number;disabled:boolean};
        setMessage(`Đã tạo ${result.created} kỳ và chuyển ${result.reviewed} kỳ sang chờ kiểm tra. Không tính hoặc chuyển tiền.`);
      } else {
        keyRef.current=null;
        if(url===root){setFormOpen(false);setStart("");setEnd("");setFormRevision(v=>v+1);}
        setMessage("Đã cập nhật trạng thái kỳ. Không có nghiệp vụ tiền nào được thực hiện.");
      }
      setNeedsSync(true);
      await synchronizeList();
    }catch(cause){
      setError(cause instanceof Error?cause.message:"Không thể kết nối máy chủ.");
    }finally{mutation.current=false;setBusy(false);}
  }
  const createManual=()=>{
    if(!keyRef.current)keyRef.current=crypto.randomUUID();
    void call(root,{
      expectedScheduleVersion:schedule.version,
      requestKey:keyRef.current,startDate:start,endDate:end,
    });
  };

  async function changeDraft(cycle:CycleRecord,action:"edit"|"cancel"){
    if(busy||refreshing||needsSync||mutation.current||cycle.state==="locked"||!schedule.canManage)return;
    if(action==="edit"&&(cycle.source!=="manual"||!editing||editing.id!==cycle.id))return;
    mutation.current=true;
    setBusy(true);setError("");setMessage("");
    try{
      const body=action==="edit"?{
        expectedVersion:cycle.version,expectedDraftRevision:cycle.draftRevision,
        startDate:editing!.start,endDate:editing!.end,
      }:{
        expectedVersion:cycle.version,expectedDraftRevision:cycle.draftRevision,
      };
      const response=await fetch(`${root}/${cycle.id}`,{
        method:action==="edit"?"PATCH":"DELETE",
        credentials:"same-origin",cache:"no-store",
        headers:{"content-type":"application/json"},body:JSON.stringify(body),
      });
      const payload:unknown=await response.json().catch(()=>null);
      if(!response.ok)throw Error(payload&&typeof payload==="object"&&
        "error" in payload&&typeof (payload as {error?:unknown}).error==="string"
        ? (payload as {error:string}).error:"Không cập nhật được kỳ.");
      setEditing(null);setConfirmCancel(null);
      if(action==="cancel"&&cycle.source==="scheduled"){
        // The next step is the owner's manual replacement, never an automatic
        // financial/calendar write. Preserve the explicit period boundary.
        setStart(cycle.periodStart);
        setEnd(addCalendarDays(cycle.periodStart,1));
        keyRef.current=null;
        setFormRevision(v=>v+1);
        setFormOpen(true);
      }
      setMessage(action==="edit"
        ?"Đã cập nhật kỳ chưa chốt. Hãy kiểm tra lại số liệu trước khi chốt."
        :cycle.source==="scheduled"
          ?"Đã hủy kỳ theo lịch. Kỳ này sẽ không tự sinh lại; hãy tạo các kỳ thủ công cần thiết."
          :"Đã hủy kỳ chưa chốt; lịch sử vẫn được lưu để kiểm toán.");
      setNeedsSync(true);
      await synchronizeList();
    }catch(cause){
      setError(cause instanceof Error?cause.message:"Lỗi kết nối.");
      startTransition(()=>router.refresh());
    }finally{mutation.current=false;setBusy(false);}
  }

  return <section className="space-y-4 rounded-3xl border bg-card p-5"
    aria-labelledby="cycle-lifecycle-title" aria-busy={busy||refreshing||needsSync}>
    {(busy||refreshing)&&<p role="status" className="app-caption">Đang đồng bộ danh sách kỳ…</p>}
    <div className="space-y-1">
      <h2 id="cycle-lifecycle-title" className="text-lg font-semibold">
        Kỳ quyết toán (chế độ chuẩn bị)
      </h2>
      <p className="text-sm text-muted-foreground">
        Kỳ thủ công Đang mở hoặc Chờ kiểm tra có thể sửa hay xóa trước khi chốt.
        Kỳ theo lịch chỉ được hủy, không sửa ngày riêng lẻ. Kỳ đã chốt không thể
        thay đổi; hóa đơn và công nợ luôn được giữ nguyên.
      </p>
    </div>
    {!requestedEnabled
      ? <p className="rounded-xl bg-secondary p-3 text-sm">
          Chế độ quyết toán chưa được bật cho nhóm. Không tạo kỳ mới.
        </p>
      : !active
        ? <p className="rounded-xl bg-secondary p-3 text-sm">
            Chưa có lịch đã tới ngày bắt đầu. Không thể tạo kỳ trước thời điểm hiệu lực.
          </p>
        : <div className="space-y-4">
          {canCreateManual&&<div ref={formRef} id="manual-cycle-form" className="scroll-mt-20 rounded-2xl border p-3">
            <button type="button" aria-expanded={formOpen} aria-controls="manual-cycle-fields" disabled={busy||refreshing} onClick={()=>setFormOpen(v=>!v)} className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold">Tạo kỳ mới <span aria-hidden="true">{formOpen?"−":"+"}</span></button>
            <div key={formRevision} id="manual-cycle-fields" hidden={!formOpen} className="space-y-3 pt-2">
            {!manualActive&&<p className="text-xs text-muted-foreground">
              Có thể tạo kỳ trong khoảng lịch Thủ công cũ hoặc trong một kỳ
              định kỳ chưa chốt đã được chủ nhóm hủy. Để chia nhỏ kỳ định kỳ,
              hãy hủy kỳ đó trước tại danh sách bên dưới. Kỳ đó sẽ không tự
              sinh lại, kể cả phần ngày chưa được tạo kỳ thủ công. Kỳ đã chốt
              không thể thay thế; các kỳ định kỳ khác không thay đổi.
            </p>}

            {!start&&!end&&<p className="app-caption">Chọn khoảng ngày chưa có kỳ, bắt đầu không muộn hơn hôm nay.</p>}
            <DateDMYInput value={start} onChange={editStart} label="Bắt đầu kỳ"/>
            <DateDMYInput value={end?addCalendarDays(end,-1):""}
              onChange={editEnd} label="Ngày cuối cùng của kỳ"/>
            {start&&end&&start<end&&!validManualRange&&
              <p role="alert" className="text-xs text-destructive">
                Chỉ được tạo trong lịch Thủ công hoặc khoảng kỳ định kỳ đã hủy
                và chưa chốt. Không được vượt ranh giới lịch hay chồng kỳ đã có.
              </p>}
            <p className="text-xs text-muted-foreground">
              Khoảng ngày không được chồng lấn các kỳ đang hoạt động. Tạo kỳ không phát sinh khoản chi,
              bù nợ hoặc thanh toán.
            </p>
            <button type="button" disabled={busy||refreshing||needsSync||!validManualRange}
              onClick={createManual}
              className="min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {busy?"Đang xử lý...":"Tạo kỳ thủ công"}
            </button>
            </div>
          </div>}
          {!manualActive&&<button type="button" disabled={busy||refreshing||needsSync}
            onClick={()=>void call(root+"/refresh",{})}
            className="min-h-11 rounded-xl border px-4 py-3 text-sm font-medium disabled:opacity-50">
            {busy?"Đang kiểm tra...":"Kiểm tra các kỳ đến hạn"}
          </button>}
        </div>}
    <div className="space-y-3 border-t pt-4">
      <a href={`/groups/${groupId}/cycles?tab=completed`} className="app-action app-action-secondary">Xem kỳ đã hoàn tất</a>
      <h3 className="text-sm font-semibold">Các kỳ chưa hoàn tất</h3>
      {activeCycles.length===0&&<p className="app-caption">Không có kỳ cần quản lý trong danh sách gần nhất.</p>}
      {activeCycles.map(cycle=><div key={cycle.id} id={`cycle-${cycle.id}`}
        className="scroll-mt-24 space-y-2 rounded-2xl border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">
            {formatDateDMY(cycle.periodStart)} – {formatDateDMY(addCalendarDays(cycle.periodEnd,-1))}
          </span>
          <span className={cycle.settlementCompletedAt
            ?"rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
            :"rounded-full bg-secondary px-2.5 py-1 text-xs font-medium"}>
            {cycle.settlementCompletedAt?<span className="inline-flex items-center gap-1"><AppIcon name="check" size={14}/>Hoàn tất</span>:cycle.state==="locked"?"Đã chốt số liệu":cycle.state==="review"?"Chờ kiểm tra":"Đang mở"}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {cycle.source==="manual"?"Kỳ thủ công":"Kỳ theo lịch"}
          {" · "}{cycle.timeZone}
          {cycle.reviewedAt?` · Chờ kiểm tra từ ${formatDateTimeDMY(cycle.reviewedAt)}`:""}
          {cycle.settlementCompletedAt?` · Hoàn tất lúc ${formatDateTimeDMY(cycle.settlementCompletedAt)}`:""}
        </p>
        {cycle.state!=="locked"&&schedule.canManage&&
          <div className="space-y-3 rounded-xl border p-3">
            <div className="flex flex-wrap gap-2">
              {cycle.source==="manual"&&<button type="button" disabled={busy||refreshing||needsSync}
                onClick={()=>{setEditing({id:cycle.id,start:cycle.periodStart,end:cycle.periodEnd});setConfirmCancel(null);}}
                className="min-h-11 rounded-xl border px-3 text-sm font-medium">Sửa kỳ</button>}
              <button type="button" disabled={busy||refreshing||needsSync}
                onClick={()=>{setConfirmCancel(cycle.id);setEditing(null);}}
                className="min-h-11 rounded-xl border border-destructive px-3 text-sm text-destructive">
                {cycle.source==="manual"?"Xóa kỳ":"Hủy kỳ theo lịch"}
              </button>
            </div>
            {editing?.id===cycle.id&&<div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Chỉ được sửa kỳ chưa chốt số liệu. Với kỳ Chờ kiểm tra, cần xem lại bản tổng hợp trước khi chốt; hóa đơn và công nợ không thay đổi.
              </p>
              <DateDMYInput label="Bắt đầu kỳ" value={editing.start}
                onChange={value=>setEditing(old=>old&&old.id===cycle.id?{...old,start:value}:old)}/>
              <DateDMYInput label="Ngày cuối cùng của kỳ"
                value={editing.end?addCalendarDays(editing.end,-1):""}
                onChange={value=>setEditing(old=>old&&old.id===cycle.id?
                  {...old,end:value?addCalendarDays(value,1):""}:old)}/>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy||refreshing||needsSync||!editing.start||!editing.end}
                  onClick={()=>void changeDraft(cycle,"edit")}
                  className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground">
                  Lưu thay đổi
                </button>
                <button type="button" disabled={busy||refreshing||needsSync} onClick={()=>setEditing(null)}
                  className="min-h-11 rounded-xl border px-4 text-sm">Đóng</button>
              </div>
            </div>}
            {confirmCancel===cycle.id&&<div role="group" aria-label="Xác nhận hủy kỳ chưa chốt"
              className="space-y-2">
              <p className="text-sm">
                {cycle.source==="scheduled"
                  ?"Hủy kỳ theo lịch này? Kỳ sẽ không được sinh lại. Lịch định kỳ của nhóm không đổi."
                  :"Xóa kỳ này khỏi danh sách và giải phóng khoảng ngày?"}
                {" "}Không thể hoàn tác. Lịch sử vẫn được giữ để kiểm toán.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy||refreshing||needsSync}
                  onClick={()=>void changeDraft(cycle,"cancel")}
                  className="min-h-11 rounded-xl bg-destructive px-4 text-sm font-semibold text-destructive-foreground">
                  Xác nhận xóa kỳ
                </button>
                <button type="button" disabled={busy||refreshing||needsSync} onClick={()=>setConfirmCancel(null)}
                  className="min-h-11 rounded-xl border px-4 text-sm">Giữ kỳ</button>
              </div>
            </div>}
          </div>}
        {cycle.state==="open"&&requestedEnabled&&schedule.canManage&&
          Date.parse(cycle.endAt)<=Date.parse(renderedAt)&&
          <button type="button" disabled={busy||refreshing||needsSync}
            onClick={()=>void call(`${root}/${cycle.id}/review`,{
              expectedVersion:cycle.version,expectedDraftRevision:cycle.draftRevision,
            })}
            className="min-h-11 rounded-xl border px-3 py-2 text-sm font-medium disabled:opacity-50">
            Chuyển sang chờ kiểm tra
          </button>}
        {(cycle.state==="review"||cycle.state==="locked")&&
          <SettlementSnapshotPanel key={cycle.id+"-"+cycle.draftRevision}
            groupId={groupId} cycleId={cycle.id} version={cycle.version}
            draftRevision={cycle.draftRevision} canManage={requestedEnabled&&schedule.canManage}
            locked={cycle.state==="locked"}/>}

      </div>)}
    </div>
    {error&&<button type="button" disabled={busy||refreshing} className="min-h-11 rounded-xl border px-3 text-sm" onClick={()=>{if(mutation.current)return;mutation.current=true;setBusy(true);setError("");void synchronizeList().catch(e=>setError(e instanceof Error?e.message:"Không tải được danh sách kỳ.")).finally(()=>{mutation.current=false;setBusy(false);});}}>Tải lại danh sách kỳ</button>}
    {message&&<p role="status" className="text-sm text-muted-foreground">{message}</p>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
