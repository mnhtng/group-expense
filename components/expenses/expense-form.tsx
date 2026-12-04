"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { InlineConfirmation } from "@/components/ui/inline-confirmation";
import { OptionalNoteField } from "@/components/ui/optional-note-field";
import { DateDMYInput } from "@/components/ui/date-dmy-input";
import { todayVietnamISO } from "@/lib/date-format";

type Member = { id: string; name: string; role: string };
export type StoredRecurring = {
  id:string;title:string;notes:string;startsOn:string;dayOfMonth:number;
  payerId:string;version:number;
  items:{name:string;quantity:number;unitPriceMinor:string;
    shares:{userId:string;amountMinor:string}[]}[];
};
export type StoredExpense = {
  id: string; title: string; notes: string; occurredOn: string; payerId: string;
  version: number;
  items: { id: string; name: string; quantity: number; unitPriceMinor: string;
    shares: { userId: string; amountMinor: string }[] }[];
};
type Row = {
  key: string; name: string; quantity: string; unitPriceMinor: string;
  participants: string[]; mode: "equal" | "manual"; custom: Record<string, string>;
};
const formatVnd = (minor: bigint) => new Intl.NumberFormat("vi-VN").format(minor) + " ₫";
function nextRow(members: Member[]): Row {
  return { key: crypto.randomUUID(), name: "", quantity: "1", unitPriceMinor: "",
    participants: members.map(m => m.id), mode: "equal", custom: {} };
}
function fromStored(item: StoredExpense["items"][number]): Row {
  return { key: item.id, name: item.name, quantity: String(item.quantity),
    unitPriceMinor: item.unitPriceMinor,
    participants: item.shares.map(s => s.userId), mode: "manual",
    custom: Object.fromEntries(item.shares.map(s => [s.userId, s.amountMinor])) };
}
export function ExpenseForm({ groupId, members, expense, recurringMode=false, recurringRule, creatorId }: {
  groupId: string; members: Member[]; expense?: StoredExpense;
  recurringMode?:boolean;recurringRule?:StoredRecurring;creatorId?:string;
}) {
  const router = useRouter();
  const recurring=recurringMode || Boolean(recurringRule);
  const [title, setTitle] = useState(recurringRule?.title ?? expense?.title ?? "");
  const [notes, setNotes] = useState(recurringRule?.notes ?? expense?.notes ?? "");
  const [occurredOn, setOccurredOn] = useState(recurringRule?.startsOn ?? expense?.occurredOn ?? todayVietnamISO());
  const [dayOfMonth,setDayOfMonth] = useState(recurringRule?.dayOfMonth ??
    Number(todayVietnamISO().slice(8,10)));
  const [payerId, setPayerId] = useState(recurringRule?.payerId ?? expense?.payerId ?? members[0]?.id ?? "");
  const [rows, setRows] = useState<Row[]>(() => recurringRule
    ? recurringRule.items.map((item,index)=>fromStored({...item,id:`recurring-${index}`}))
    : expense?.items.map(fromStored) ?? [nextRow(members)]);
  const [step,setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const savedForm = useRef(false);
  const createRetry=useRef<{hash:string;key:string}|null>(null);
  const [error, setError] = useState("");
  const [removeRowKey,setRemoveRowKey] = useState<string|null>(null);
  const isNewExpense=!recurring&&!expense;
  const retryStorage=creatorId?"expense-create-retry:"+creatorId+":"+groupId:null;
  useEffect(()=>{
    // A restored document may retain React state and refs after navigation.
    const restore=(event:PageTransitionEvent)=>{
      if(event.persisted&&savedForm.current)window.location.reload();
    };
    window.addEventListener("pageshow",restore);
    return ()=>window.removeEventListener("pageshow",restore);
  },[]);
  function changeRow(key: string, update: Partial<Row>) {
    setRows(prev => prev.map(row => row.key === key ? { ...row, ...update } : row));
  }
  const total = useMemo(() => rows.reduce((sum, item) => {
    if (!/^\d+$/.test(item.quantity) || !/^\d+$/.test(item.unitPriceMinor)) return sum;
    return sum + BigInt(item.quantity) * BigInt(item.unitPriceMinor);
  }, 0n), [rows]);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    if (!occurredOn) { setError("Ngày chi tiêu không hợp lệ. Nhập theo d/m/yyyy."); return; }
    if (!title.trim()) { setStep(0); setError("Nhập tên khoản chi."); return; }
    if(step===0){setStep(1);window.scrollTo({top:0});return;}
    if(rows.some(row=>!row.name.trim()||!/^\d+$/.test(row.unitPriceMinor)||!/^\d+$/.test(row.quantity)||BigInt(row.quantity)<1n)){
      setError("Nhập tên món, số lượng và đơn giá hợp lệ.");return;
    }
    submitting.current=true;
    let saved=false;
    setSaving(true); setError("");
    const payload = {
      title, notes, occurredOn, payerId,
      items: rows.map(row => ({
        name: row.name, quantity: Number(row.quantity),
        unitPriceMinor: row.unitPriceMinor,
        participants: row.participants,
        ...(row.mode === "manual" ? {
          shares: row.participants.map(id => ({ userId: id, amountMinor: row.custom[id] ?? "" }))
        } : {}),
      })),
    };
    try {
      const path=recurring
        ? `/api/groups/${groupId}/recurring${recurringRule?`/${recurringRule.id}`:""}`
        : `/api/groups/${groupId}/expenses${expense ? `/${expense.id}` : ""}`;
      let requestKey:string|undefined;
      if(isNewExpense){
        const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)));
        const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
        let prior=createRetry.current;
        if(!prior&&retryStorage){
          try{prior=JSON.parse(sessionStorage.getItem(retryStorage)??"null");}catch{}
        }
        requestKey=prior?.hash===hash?prior.key:crypto.randomUUID();
        createRetry.current={hash,key:requestKey};
        if(retryStorage){try{sessionStorage.setItem(retryStorage,JSON.stringify(createRetry.current));}catch{}}
      }
      const response = await fetch(path, {
        method: (recurringRule || expense) ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", ...(requestKey?{"Idempotency-Key":requestKey}:{}) },
        credentials: "same-origin",
        cache: "no-store",
        body:JSON.stringify(recurring
          ? (recurringRule
            ? {expectedVersion:recurringRule.version,rule:{
                title,notes,startsOn:occurredOn,dayOfMonth,payerId,items:payload.items,
              }}
            : {title,notes,startsOn:occurredOn,dayOfMonth,payerId,items:payload.items})
          : expense
            ? {expectedVersion:expense.version,expense:payload}
            : payload),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result?.error ?? "Không thể lưu khoản chi.");
        return;
      }
      saved=true;
      savedForm.current=true;
      if(isNewExpense){
        createRetry.current=null;
        if(retryStorage){try{sessionStorage.removeItem(retryStorage);}catch{}}
        setTitle("");setNotes("");setOccurredOn(todayVietnamISO());
        setPayerId(members[0]?.id??"");setRows([nextRow(members)]);
        setRemoveRowKey(null);setStep(0);setError("");setSaving(false);
        // Replace the actual document, not a potentially cached client route.
        // A fresh visit cannot reuse the successful form or submitting guard.
        window.location.replace(`/groups/${groupId}/expenses/${result.id}`);
        return;
      }
      // Do not leave a successfully saved form in the browser back stack.
      router.replace(recurring
        ? `/groups/${groupId}/recurring`
        : `/groups/${groupId}/expenses/${result.id}`);
      router.refresh();
    } catch {
      setError("Lỗi kết nối. Kiểm tra mạng rồi thử lại.");
    } finally { setSaving(false);if(!saved)submitting.current=false; }
  }

  return <form onSubmit={onSubmit} autoComplete="off" className="space-y-5 pb-8">
    <div className="app-segments" role="group" aria-label="Bước thêm khoản chi">
      <button type="button" aria-current={step===0?"step":undefined} className={`app-segment ${step===0?"app-segment-active":""}`} onClick={()=>setStep(0)}>Thông tin</button>
      <button type="button" aria-current={step===1?"step":undefined} className={`app-segment ${step===1?"app-segment-active":""}`} onClick={event=>{if(event.currentTarget.form?.reportValidity())setStep(1);}}>Chia tiền</button>
    </div>
    {step===0&&<div className="space-y-4 rounded-3xl border bg-card p-5">
      <label className="block text-sm font-medium">Tên khoản chi
        <input required maxLength={160} value={title} onChange={e => setTitle(e.target.value)}
          placeholder="Ví dụ: Mua đồ ăn tối" className="mt-1 w-full rounded-xl border bg-background p-3"/>
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DateDMYInput value={occurredOn} onChange={setOccurredOn}
          label={recurring?"Bắt đầu từ":"Ngày chi tiêu"} />
        <label className="text-sm font-medium">Người trả tiền
          <select required value={payerId} onChange={e => setPayerId(e.target.value)}
            className="mt-1 w-full min-w-0 rounded-xl border bg-background p-3">
            {members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
        </label>
      </div>
      {recurring&&<div className="space-y-2 rounded-xl bg-secondary/70 p-4">
        <label className="block text-sm font-medium">Lặp lại vào ngày
          <select value={dayOfMonth} onChange={event=>setDayOfMonth(Number(event.target.value))}
            className="mt-1 min-h-12 w-full rounded-xl border bg-background p-3 text-base">
            {Array.from({length:31},(_,index)=><option key={index+1} value={index+1}>
              Ngày {index+1} hằng tháng
            </option>)}
          </select>
        </label>
        <p className="text-xs text-muted-foreground">
          Tháng ngắn sẽ dùng ngày cuối tháng.
        </p>
      </div>}
      <OptionalNoteField value={notes} onChange={setNotes}/>
    </div>}
    {step===1&&    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Các món ({rows.length})</h2>
        <button type="button" disabled={rows.length >= 50} onClick={() => setRows(prev => [...prev, nextRow(members)])}
          className="min-h-11 rounded-xl bg-secondary px-3 py-2 text-sm font-semibold">+ Thêm món</button>
      </div>
      {rows.map((row, index) => {
        const amount = /^\d+$/.test(row.quantity) && /^\d+$/.test(row.unitPriceMinor)
          ? BigInt(row.quantity) * BigInt(row.unitPriceMinor) : 0n;
        return <section key={row.key} className="space-y-4 rounded-3xl border bg-card p-5">
          <div className="flex items-center justify-between">
            <strong className="text-sm">Món {index + 1}</strong>
            <button type="button" disabled={rows.length === 1}
              className="min-h-11 rounded-xl px-3 text-sm text-destructive disabled:opacity-50"
              onClick={() => setRemoveRowKey(row.key)}>Xóa món</button>
          </div>
          {removeRowKey===row.key&&<InlineConfirmation
            title={`Xóa món ${index+1}?`}
            description="Món và số tiền đã nhập sẽ bị xóa."
            confirmLabel="Xóa món" danger
            onCancel={()=>setRemoveRowKey(null)}
            onConfirm={()=>{
              setRows(prev=>prev.filter(x=>x.key!==row.key));
              setRemoveRowKey(null);
            }}/>}
          <input aria-label={`Tên món ${index + 1}`} required maxLength={160} value={row.name}
            onChange={e => changeRow(row.key, { name: e.target.value })}
            placeholder="Tên món hàng" className="w-full rounded-xl border bg-background p-3"/>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-muted-foreground">Số lượng
              <input type="number" min="1" max="9999" step="1" required inputMode="numeric"
                value={row.quantity} onChange={e => changeRow(row.key, { quantity: e.target.value })}
                className="mt-1 w-full rounded-xl border bg-background p-3 text-base text-foreground"/>
            </label>
            <label className="text-xs text-muted-foreground">Đơn giá (VND)
              <input type="text" required inputMode="numeric" pattern="[0-9]+" autoComplete="off"
                value={row.unitPriceMinor} onChange={e => changeRow(row.key, { unitPriceMinor: e.target.value.replace(/\s/g, "") })}
                className="mt-1 w-full rounded-xl border bg-background p-3 text-base text-foreground"/>
            </label>
          </div>
          <p className="text-right text-sm font-semibold">Thành tiền: {formatVnd(amount)}</p>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Chia cho</legend>
            <div className="flex flex-wrap gap-2">
              {members.map(member => {
                const active = row.participants.includes(member.id);
                return <label key={member.id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${active ? "bg-secondary" : "opacity-70"}`}>
                  <input type="checkbox" checked={active} onChange={e => changeRow(row.key, {
                    participants: e.target.checked
                      ? [...row.participants, member.id]
                      : row.participants.filter(id => id !== member.id),
                  })}/>
                  {member.name}
                </label>;
              })}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-3 text-sm">
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name={`mode-${row.key}`} checked={row.mode === "equal"}
                onChange={() => changeRow(row.key, { mode: "equal" })}/> Chia đều
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name={`mode-${row.key}`} checked={row.mode === "manual"}
                onChange={() => changeRow(row.key, { mode: "manual" })}/> Nhập số tiền
            </label>
          </div>
          {row.mode === "manual" && <div className="space-y-2 rounded-xl bg-muted p-3">
            {row.participants.map(id => <label key={id} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 truncate">{members.find(m => m.id === id)?.name ?? "Thành viên"}</span>
              <input inputMode="numeric" pattern="[0-9]+" required aria-label={`Tiền chia cho ${members.find(m=>m.id===id)?.name}`}
                value={row.custom[id] ?? ""} placeholder="0"
                onChange={e => changeRow(row.key, { custom: { ...row.custom, [id]: e.target.value.trim() } })}
                className="w-32 rounded-lg border bg-background p-2 text-right text-base"/>
            </label>)}
            <p className="text-xs text-muted-foreground">Tổng phần chia phải bằng thành tiền.</p>
          </div>}
        </section>;
      })}
    </div>
    }
    {error && <p role="alert" className="rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    <div className="expense-save-footer flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-4">
      {step===1&&<div><p className="text-xs text-muted-foreground">Tổng khoản chi</p>
        <p className="text-lg font-bold tabular-nums">{formatVnd(total)}</p>
        {recurring&&<p className="text-xs text-muted-foreground">Mỗi tháng</p>}</div>}
      <button type="submit" disabled={saving || !members.length}
        className="rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground disabled:opacity-50">
        {step===0?"Tiếp":saving?"Đang lưu...":recurring
          ? recurringRule?"Lưu mẫu định kỳ":"Tạo chi phí hằng tháng"
          : expense?"Lưu thay đổi":"Tạo khoản chi"}
      </button>
    </div>
  </form>;
}
