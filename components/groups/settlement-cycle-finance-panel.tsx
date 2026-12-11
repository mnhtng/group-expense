"use client";
import {AppIcon} from "@/components/ui/app-icon";

import Link from "next/link";
import {CycleViewLink} from "@/components/ui/app-screen";
import {useRouter} from "next/navigation";
import {useEffect,useRef,useState,useTransition} from "react";
import type {BilateralProposalPreview} from "@/lib/settlement-cycles/proposals";
import type {BatchPairPreview} from "@/lib/settlement-cycles/repayments";
import {summarizeBilateralPreview,cashActionCopy} from "@/lib/settlement-cycles/finance-ux";

type Member={id:string;name:string};
type PairCard={member:Member;preview:BilateralProposalPreview};
const money=(s:string)=>new Intl.NumberFormat("vi-VN").format(BigInt(s))+" ₫";
const endpoint=(g:string,c:string)=>"/api/groups/"+g+"/settlement-cycle/cycles/"+c;
async function json<T>(url:string,method="GET",data?:Record<string,unknown>,
  signal?:AbortSignal):Promise<T>{
  const res=await fetch(url,{method,credentials:"same-origin",cache:"no-store",signal,
    ...(data?{headers:{"content-type":"application/json"},body:JSON.stringify(data)}:{})});
  const body:unknown=await res.json().catch(()=>null);
  if(!res.ok){
    const message=body&&typeof body==="object"&&"error" in body&&
      typeof body.error==="string"?body.error:"Không thể xử lý. Hãy thử lại.";
    throw Object.assign(Error(message),{status:res.status});
  }
  return body as T;
}
function PairDetail({groupId,cycleId,me,member,people,enabled,refreshing,serverRevision,onBegin,onEnd,onUpdated}:{
  groupId:string;cycleId:string;me:string;member:Member;people:Member[];
  enabled:boolean;refreshing:boolean;serverRevision:string;onBegin:()=>boolean;onEnd:()=>void;onUpdated:(message?:string)=>void;
}){
  const other=member.id;
  const root=endpoint(groupId,cycleId);
  const [proposal,setProposal]=useState<BilateralProposalPreview|null>(null);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const readKey=serverRevision+":"+revision;
  const [loadedKey,setLoadedKey]=useState("");
  const cashRetryKey=useRef<{fingerprint:string;key:string}|null>(null);
  const retryKey=useRef<{operation:string;key:string}|null>(null);
  const name=(id:string)=>people.find(p=>p.id===id)?.name??"Thành viên";
  useEffect(()=>{
    const ctrl=new AbortController();
    const q=new URLSearchParams({partyAId:me,partyBId:other});
    void json<BilateralProposalPreview>(root+"/bilateral-proposals?"+q,
      "GET",undefined,ctrl.signal)
      .then(result=>{if(!ctrl.signal.aborted){setProposal(result);setError("");}})
      .catch(e=>{if(!ctrl.signal.aborted){setProposal(null);
        setError(e instanceof Error?e.message:"Không tải được số dư.");}})
      .finally(()=>{if(!ctrl.signal.aborted){setLoadedKey(readKey);setLoading(false);}});
    return ()=>ctrl.abort();
  },[root,me,other,readKey]);
  const reload=(message?:string)=>{
    setLoading(true);
    setRevision(v=>v+1);
    onUpdated(message);
  };
  const run=async(action:"start"|"confirm"|"reject"|"cancel")=>{
    if(!proposal||saving||refreshing||!enabled||!onBegin())return;
    const operation=action+":"+proposal.fingerprint;
    if(retryKey.current?.operation!==operation)
      retryKey.current={operation,key:crypto.randomUUID()};
    const requestKey=retryKey.current.key;
    setSaving(true);setError("");
    try{
      await json(root+"/pair-cash","POST",{
        action,otherId:other,
        expectedFingerprint:proposal.fingerprint,
        expectedVersion:proposal.currentVersion,requestKey,
      });
      retryKey.current=null;
      reload(action==="start"?"Đã gửi yêu cầu mới. Chờ bên đối ứng xác nhận.":action==="confirm"?"Đã xác nhận thanh toán.":action==="reject"?"Đã từ chối yêu cầu. Công nợ chưa thay đổi.":"Đã hủy yêu cầu.");
    }catch(e){
      if(e&&typeof e==="object"&&"status" in e&&e.status===409){
        retryKey.current=null;
        reload();
      }
      setError(e instanceof Error?e.message:"Không có kết nối. Hãy thử lại.");
    }finally{setSaving(false);onEnd();}
  };
  const runOneWay=async(action:"start"|"confirm"|"reject"|"cancel",settlementId?:string)=>{
    if(!proposal||saving||refreshing||!enabled||!onBegin())return;
    setSaving(true);setError("");
    try{
      if(action==="start"){
        const p=summarizeBilateralPreview(proposal);
        if(!p.oneWay||!p.remainingDebtorId||!p.remainingCreditorId||BigInt(p.pendingMinor)>0n||proposal.cashIntent?.status==="pending")
          throw Error("Công nợ đã thay đổi hoặc còn khoản chờ xác nhận.");
        const {pairs}=await json<{pairs:BatchPairPreview[]}>(root+"/repayments");
        const pair=pairs.find(x=>x.debtorId===p.remainingDebtorId&&x.creditorId===p.remainingCreditorId);
        if(!pair||pair.availableMinor!==p.remainingDueMinor||BigInt(pair.pendingMinor)>0n)
          throw Error("Số tiền đã thay đổi. Hãy tải lại.");
        if(cashRetryKey.current?.fingerprint!==pair.fingerprint)
          cashRetryKey.current={fingerprint:pair.fingerprint,key:crypto.randomUUID()};
        await json(root+"/repayments","POST",{
          expectedCycleVersion:3,requestKey:cashRetryKey.current.key,
          debtorId:pair.debtorId,creditorId:pair.creditorId,expectedFingerprint:pair.fingerprint,
        });
        cashRetryKey.current=null;
      }else{
        const request=proposal.pendingCashRequests.find(x=>x.id===settlementId&&x.withinCycle);
        if(!request)throw Error("Khoản thanh toán không thuộc kỳ này.");
        await json("/api/groups/"+groupId+"/settlements/"+request.id,"PATCH",{action});
      }
      reload(action==="start"?"Đã gửi yêu cầu mới. Chờ bên đối ứng xác nhận.":action==="confirm"?"Đã xác nhận thanh toán.":action==="reject"?"Đã từ chối yêu cầu. Công nợ chưa thay đổi.":"Đã hủy yêu cầu.");
    }catch(e){
      if(e&&typeof e==="object"&&"status" in e&&e.status===409){cashRetryKey.current=null;reload();}
      setError(e instanceof Error?e.message:"Không thể xử lý. Hãy thử lại.");
    }finally{setSaving(false);onEnd();}
  };
  if(loading||loadedKey!==readKey)return <p role="status" className="py-3 text-sm text-muted-foreground">Đang tải…</p>;
  if(!proposal)return <div role="alert" className="space-y-2 text-sm">
    <p>{error||"Không tải được."}</p>
    <button type="button" onClick={()=>reload()} className="min-h-11 underline">Thử lại</button>
  </div>;
  const p=summarizeBilateralPreview(proposal);
  const intent=proposal.cashIntent;
  const pending=intent?.status==="pending";
  const initiatedByMe=pending&&intent?.initiatedBy===me;
  const completed=proposal.completedSetoff;
  const netDebtor=p.debtorId;
  const netCreditor=p.creditorId;
  const myAction=!netDebtor?"Xác nhận bù trừ":
    netDebtor===me?"Đã chuyển tiền":"Đã nhận tiền";
  const canStart=!completed&&!pending&&p.canOffset&&!p.zeroNetOffset&&BigInt(p.pendingMinor)===0n&&proposal.writable&&!proposal.staleCurrent;
  const canConfirm=!completed&&pending&&!initiatedByMe&&intent?.amountMinor!=="0"&&
    !proposal.staleCurrent&&proposal.writable;
  return <div className="space-y-3 border-t pt-3">
    {completed&&<p className="text-sm font-semibold">
      {BigInt(p.cashPaidMinor)>0n?"Đã trả "+money(p.cashPaidMinor):
       p.pairSettled?"Không cần chuyển tiền":"Chưa ghi nhận tiền trả"}
    </p>}
    {!completed&&p.canOffset&&<>
      <p className="text-sm text-muted-foreground">
        Cấn trừ {money(p.offsetMinor)} mỗi chiều
      </p>
      <div className="flex items-center justify-between gap-2 rounded-xl bg-secondary/60 p-3">
        <span className="text-sm">
          {netDebtor&&netCreditor
            ?name(netDebtor)+" trả "+name(netCreditor)
            :"Hai bên không cần chuyển tiền"}
        </span>
        <strong className="text-base tabular-nums">{money(p.residualMinor)}</strong>
      </div>
      {p.zeroNetOffset&&<p className="text-sm text-muted-foreground">Không chuyển tiền. Hệ thống tự kiểm tra và cấn trừ công nợ bằng nhau khi đủ điều kiện.</p>}
      {!pending&&BigInt(p.pendingMinor)>0n&&<p className="text-sm text-muted-foreground">Hãy xử lý khoản thanh toán đang chờ trước khi bù nợ.</p>}
    </>}
    {!completed&&!p.canOffset&&!pending&&<div className="space-y-2">
      {p.pairSettled?<p className="text-sm font-semibold">{p.hasCashHistory?"Đã trả "+money(p.cashPaidMinor):"Không còn công nợ"}</p>:<>
        <p className="text-sm text-muted-foreground">{p.oneWay?"Khoản này chỉ cần trả tiền, không có nợ để bù.":"Chưa có khoản có thể bù nợ."}</p>
        <p className="text-sm font-semibold">{p.remainingDebtorId&&p.remainingCreditorId?name(p.remainingDebtorId)+" trả "+name(p.remainingCreditorId)+" · ":"Còn nợ · "}{money(p.remainingDueMinor)}</p>

      </>}
    </div>}
    {completed&&<p className="text-sm text-muted-foreground">
      Đã cấn trừ {money(completed.amountMinor)} mỗi chiều
      {completed.origin==="automatic_zero"?" · Tự động bù trừ, không chuyển tiền":""}
    </p>}
    {completed&&BigInt(p.remainingDueMinor)>0n&&<div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Còn {money(p.remainingDueMinor)} chưa được xác nhận thanh toán
      </p>

    </div>}
    {!pending&&p.oneWay&&BigInt(p.remainingDueMinor)>0n&&BigInt(p.pendingMinor)===0n&&proposal.pendingCashRequests.length===0&&p.remainingDebtorId&&
      <button type="button" disabled={saving||refreshing||!enabled} onClick={()=>void runOneWay("start")}
        className="min-h-12 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
        {saving?"Đang xử lý…":p.remainingDebtorId===me?"Đã chuyển tiền":"Đã nhận tiền"}
      </button>}
    {!pending&&p.oneWay&&BigInt(p.remainingDueMinor)>0n&&BigInt(p.pendingMinor)===0n&&proposal.pendingCashRequests.length===0&&<p className="app-caption">Tạo yêu cầu thanh toán mới; chỉ hoàn tất sau khi người còn lại xác nhận.</p>}
    {!pending&&proposal.pendingCashRequests.map(request=><div key={request.id} className="space-y-2 rounded-xl border p-3">
      <p className="text-sm font-medium">{money(request.amountMinor)} · {request.initiatedBy===me?"Chờ "+member.name+" xác nhận":"Chờ bạn xác nhận"}</p>
      {!request.withinCycle?<Link href={"/groups/"+groupId+"/settlements/"+request.id} className="text-sm underline">Xem khoản thanh toán nhiều kỳ</Link>:
        <div className="flex flex-wrap gap-2">
          {request.initiatedBy!==me&&<button type="button" disabled={saving||refreshing||!enabled} onClick={()=>void runOneWay("confirm",request.id)}
            className="min-h-12 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {request.debtorId===me?"Đã chuyển tiền":"Đã nhận tiền"}
          </button>}
          <button type="button" disabled={saving||refreshing||!enabled} onClick={()=>void runOneWay(request.initiatedBy===me?"cancel":"reject",request.id)}
            className="min-h-12 rounded-xl border px-4 text-sm">{request.initiatedBy===me?"Hủy":"Từ chối"}</button>
        </div>}
    </div>)}
    {pending&&<p className="text-sm text-muted-foreground" role="status">
      {intent?.amountMinor==="0"?"Bù trừ 0đ đang được hệ thống kiểm tra tự động":
      initiatedByMe
        ?"Đã báo "+(netDebtor===me?"chuyển tiền":netCreditor===me?"nhận tiền":"đối soát")+
          " · Chờ "+member.name+" xác nhận"
        :member.name+" đã báo thanh toán · Bạn kiểm tra và xác nhận"}
    </p>}
    {proposal.staleCurrent&&!completed&&p.canOffset&&!p.zeroNetOffset&&
      <p role="alert" className="text-sm text-destructive">
        Công nợ đã thay đổi. Hãy kiểm tra lại.
      </p>}
    {!completed&&<div className="flex flex-wrap gap-2">
      {(canStart||canConfirm)&&<button type="button"
        disabled={saving||refreshing||!enabled}
        onClick={()=>void run(canConfirm?"confirm":"start")}
        className="min-h-12 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
        {saving?"Đang xử lý…":myAction}
      </button>}
      {pending&&initiatedByMe&&<button type="button" disabled={saving||refreshing||!enabled}
        onClick={()=>void run("cancel")}
        className="min-h-12 rounded-xl border px-4 text-sm">Hủy</button>}
      {pending&&!initiatedByMe&&<button type="button" disabled={saving||refreshing||!enabled}
        onClick={()=>void run("reject")}
        className="min-h-12 rounded-xl border px-4 text-sm">Từ chối</button>}
    </div>}
    <CycleViewLink href={"/groups/"+groupId+"/cycles/"+cycleId+"?view=sources"}
      className="flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4">
      Xem hóa đơn trong kỳ
    </CycleViewLink>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

function BilateralPairList({groupId,cycleId,me,counterparts,people,enabled,serverRevision}:{
  groupId:string;cycleId:string;me:string;counterparts:Member[];
  people:Member[];enabled:boolean;serverRevision:string;
}){
  const router=useRouter();
  const [refreshing,startTransition]=useTransition();
  const mutation=useRef(false);
  const [mutating,setMutating]=useState(false);
  const [cards,setCards]=useState<PairCard[]>([]);
  const [selected,setSelected]=useState<string|null>(null);
  const [quickOther,setQuickOther]=useState("");
  const [busy,setBusy]=useState(true);
  const [failed,setFailed]=useState(0);
  const [feedback,setFeedback]=useState("");
  const [revision,setRevision]=useState(0);
  const readKey=serverRevision+":"+revision;
  const [loadedKey,setLoadedKey]=useState("");
  const name=(id:string)=>people.find(p=>p.id===id)?.name??"Thành viên";
  useEffect(()=>{
    const ctrl=new AbortController();
    let cursor=0,failures=0;
    const found:PairCard[]=[];
    async function scan(){
      while(cursor<counterparts.length&&!ctrl.signal.aborted){
        const member=counterparts[cursor++];
        const q=new URLSearchParams({partyAId:me,partyBId:member.id});
        try{
          const preview=await json<BilateralProposalPreview>(
            endpoint(groupId,cycleId)+"/bilateral-proposals?"+q,"GET",undefined,ctrl.signal);
          if(summarizeBilateralPreview(preview).show)found.push({member,preview});
        }catch{if(!ctrl.signal.aborted)failures++;}
      }
    }
    void Promise.all(Array.from({length:Math.min(4,counterparts.length)},()=>scan()))
      .then(()=>{
        if(ctrl.signal.aborted)return;
        found.sort((a,b)=>{
          // Keep unfinished pairs first, committed noncash entries afterwards.
          const aDone=Boolean(a.preview.completedSetoff),bDone=Boolean(b.preview.completedSetoff);
          if(aDone!==bDone)return aDone?1:-1;
          const aa=BigInt(a.preview.calculation.offsetMinor),
                bb=BigInt(b.preview.calculation.offsetMinor);
          return aa>bb?-1:aa<bb?1:a.member.name.localeCompare(b.member.name,"vi");
        });
        setCards(found);setFailed(failures);
      }).finally(()=>{if(!ctrl.signal.aborted){setLoadedKey(readKey);setBusy(false);}});
    return ()=>ctrl.abort();
  },[groupId,cycleId,me,counterparts,readKey]);
  const locked=busy||refreshing||mutating||loadedKey!==readKey;
  const begin=()=>{
    if(mutation.current||locked||!enabled)return false;
    mutation.current=true;setMutating(true);return true;
  };
  const end=()=>{mutation.current=false;setMutating(false);};
  const refresh=(message?:string)=>{
    setFeedback(message??"");setBusy(true);setRevision(v=>v+1);
    startTransition(()=>router.refresh());
  };
  // Only actual personal debt/history pairs belong in the selector, not the group roster.
  const selectedOther=cards.some(x=>x.member.id===quickOther)?quickOther:"";
  const visible=selectedOther?cards.filter(x=>x.member.id===selectedOther):cards;
  return <div role="region" aria-label="Bù nợ của tôi" className="space-y-3">
    {feedback&&<p role="status" className="rounded-xl bg-secondary p-3 text-sm">{feedback}</p>}
    <label htmlFor="cycle-pair-member" className="block text-sm font-medium">Chọn người</label>
    <select id="cycle-pair-member" value={selectedOther} disabled={locked||cards.length===0}
      onChange={e=>{setQuickOther(e.target.value);setSelected(e.target.value||null);}}
      style={{height:"48px",minHeight:"48px"}}
      className="h-12 min-h-12 w-full rounded-xl border bg-background px-3 text-base">
      <option value="">Tất cả</option>
      {cards.map(({member})=><option key={member.id} value={member.id}>{member.name}</option>)}
    </select>
    {(busy||refreshing||loadedKey!==readKey)&&<p role="status" className="text-sm text-muted-foreground">Đang tải công nợ của bạn…</p>}
    {!busy&&failed>0&&<p role="alert" className="text-sm">
      Không tải được một số khoản nợ ({failed}). <button type="button" className="underline" onClick={()=>refresh()}>Thử lại</button>
    </p>}
    {!locked&&visible.length===0&&failed===0&&<p className="rounded-xl bg-secondary p-3 text-sm">
      {selectedOther?"Không có công nợ với người này.":"Bạn không còn cặp công nợ trong kỳ."}
    </p>}
    {visible.map(({member,preview})=>{
      const s=summarizeBilateralPreview(preview),other=member.id,open=selected===other;
      return <article key={other}
        className={"rounded-2xl border p-3 "+(s.hasCompletedSetoff?"bg-secondary/20":"bg-card")}>
        <button type="button" aria-expanded={open}
          aria-controls={"bilateral-pair-"+other}
          disabled={locked}
          onClick={()=>setSelected(v=>v===other?null:other)}
          className="min-h-12 w-full space-y-1 text-left">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{name(me)} ↔ {member.name}</span>
            {s.hasCompletedSetoff&&<span
              aria-label={s.pairSettled
                ?BigInt(s.cashPaidMinor)>0n?"Đã trả đủ":"Đã tất toán"
                :"Đã bù nợ"}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <AppIcon name="check" size={14}/>
              {s.pairSettled
                ?BigInt(s.cashPaidMinor)>0n?"Đã trả đủ":"Hoàn tất"
                :"Đã bù"}
            </span>}
          </span>
          {s.hasCompletedSetoff&&<span className="block text-sm font-medium tabular-nums">
            {BigInt(s.cashPaidMinor)>0n
              ?"Đã trả "+money(s.cashPaidMinor)
              :s.pairSettled?"Không cần chuyển tiền":"Chưa ghi nhận tiền trả"}
          </span>}
          {!s.hasCompletedSetoff&&s.canOffset&&
            <span className="block text-base font-semibold tabular-nums">
              {preview.cashIntent?.status==="pending"&&preview.cashIntent.amountMinor!=="0"?"Chờ xác nhận":
               s.zeroNetOffset?"Bù trừ hết · Tự động đối soát":
               "Cần chuyển "+money(s.residualMinor)}
            </span>}
          {!s.hasCompletedSetoff&&!s.canOffset&&<span className={"block text-sm font-semibold tabular-nums "+(s.pairSettled?"text-emerald-700 dark:text-emerald-300":"")}>{s.pairSettled?s.hasCashHistory?"Đã trả "+money(s.cashPaidMinor):"Không còn công nợ":s.oneWay?"Nợ một chiều · "+money(s.remainingDueMinor):"Còn nợ · "+money(s.remainingDueMinor)}</span>}
          {!s.hasCompletedSetoff&&s.debtorId&&s.creditorId&&<span className="block text-sm text-muted-foreground">
            Còn {name(s.debtorId)} trả {name(s.creditorId)} · {money(s.residualMinor)}
          </span>}
          {s.hasCompletedSetoff&&BigInt(s.remainingDueMinor)>0n&&
            <span className="block text-sm text-muted-foreground">
              {s.remainingDebtorId&&s.remainingCreditorId
                ?"Còn "+name(s.remainingDebtorId)+" trả "+name(s.remainingCreditorId)
                :"Công nợ còn lại"}
              {" · "}{money(s.remainingDueMinor)}
            </span>}
          {BigInt(s.pendingMinor)>0n&&<span className="block text-xs text-amber-700 dark:text-amber-300">
            {money(s.pendingMinor)} đang chờ
          </span>}
          <span className="block text-xs font-medium text-primary">
            {open?"Thu gọn":s.hasCompletedSetoff||s.pairSettled?"Xem chi tiết":"Xem khoản trả"}
          </span>
        </button>
        {open&&<div id={"bilateral-pair-"+other}>
          <PairDetail key={other} groupId={groupId} cycleId={cycleId}
            me={me} member={member} people={people} enabled={enabled&&!locked} refreshing={refreshing||busy||loadedKey!==readKey} serverRevision={serverRevision} onBegin={begin} onEnd={end} onUpdated={refresh}/>
        </div>}
      </article>;
    })}
  </div>;
}

function BatchCashPanel({groupId,cycleId,userId,people,enabled,serverRevision}:{
  groupId:string;cycleId:string;userId:string;people:Member[];enabled:boolean;serverRevision:string;
}){
  const router=useRouter(),url=endpoint(groupId,cycleId)+"/repayments";
  const [refreshing,startTransition]=useTransition();
  const mutation=useRef(false);
  const [pairs,setPairs]=useState<BatchPairPreview[]>([]);
  const [loading,setLoading]=useState(true);
  const [sending,setSending]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [created,setCreated]=useState<string|null>(null);
  const [revision,setRevision]=useState(0);
  const readKey=serverRevision+":"+revision;
  const [loadedKey,setLoadedKey]=useState("");
  const key=useRef<{pair:string;id:string}|null>(null);
  const name=(id:string)=>people.find(p=>p.id===id)?.name??"Thành viên";
  useEffect(()=>{
    const ctrl=new AbortController();
    void json<{pairs:BatchPairPreview[]}>(url,"GET",undefined,ctrl.signal)
      .then(x=>{if(!ctrl.signal.aborted){setPairs(x.pairs.filter(p=>
        p.debtorId===userId||p.creditorId===userId));setError("");}})
      .catch(e=>{if(!ctrl.signal.aborted){setPairs([]);
        setError(e instanceof Error?e.message:"Không thể tải khoản nợ.");}})
      .finally(()=>{if(!ctrl.signal.aborted){setLoadedKey(readKey);setLoading(false);}});
    return ()=>ctrl.abort();
  },[url,userId,readKey]);
  const pay=async(p:BatchPairPreview)=>{
    const pair=p.debtorId+":"+p.creditorId+":"+p.fingerprint;
    if(mutation.current||sending||loading||refreshing||loadedKey!==readKey||!enabled||(p.debtorId!==userId&&p.creditorId!==userId))return;
    mutation.current=true;
    if(key.current?.pair!==pair)key.current={pair,id:crypto.randomUUID()};
    setSending(pair);setError("");
    try{
      const result=await json<{id:string}>(url,"POST",{
        expectedCycleVersion:3,requestKey:key.current.id,
        debtorId:p.debtorId,creditorId:p.creditorId,
        expectedFingerprint:p.fingerprint,
      });
      setCreated(result.id);key.current=null;setLoading(true);setRevision(x=>x+1);
      startTransition(()=>router.refresh());
    }catch(e){
      if(e&&typeof e==="object"&&"status" in e&&e.status===409){
        key.current=null;setLoading(true);setRevision(x=>x+1);
      }
      setError(e instanceof Error?e.message:"Không tạo được khoản trả.");
    }finally{mutation.current=false;setSending(null);}
  };
  return <section aria-label="Trả tiền của tôi" className="space-y-3 rounded-3xl border bg-card p-4">
    <h2 className="text-base font-semibold">Trả tiền của tôi</h2>
    {created&&<p role="status" className="rounded-xl bg-secondary p-3 text-sm">
      Chờ người kia xác nhận ·
      {" "}<Link href={"/groups/"+groupId+"/settlements/"+created}
        className="underline">Xem khoản trả</Link>
    </p>}
    {loading&&<p role="status" className="text-sm text-muted-foreground">Đang tải…</p>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {!loading&&pairs.length===0&&<p className="text-sm text-muted-foreground">
      Bạn không còn khoản khả dụng để trả hoặc nhận.
    </p>}
    {!loading&&pairs.map(p=>{
      const copy=cashActionCopy(p.debtorId,p.creditorId,userId);
      const opposite=pairs.some(q=>q.debtorId===p.creditorId&&q.creditorId===p.debtorId);
      return <article key={p.debtorId+":"+p.creditorId} className="space-y-2 rounded-2xl border p-3">
        <p className="font-semibold">{name(p.debtorId)} → {name(p.creditorId)}</p>
        <strong className="block text-xl tabular-nums">{money(p.availableMinor)}</strong>
        <p className="text-xs text-muted-foreground">{p.allocationCount} khoản</p>
        {BigInt(p.pendingMinor)>0n&&<p className="text-xs text-amber-700 dark:text-amber-300">
          Đang chờ: {money(p.pendingMinor)}
        </p>}
        {opposite&&<CycleViewLink className="block text-sm underline"
          href={"/groups/"+groupId+"/cycles/"+cycleId+"?view=settle"}>Bù nợ trước</CycleViewLink>}
        <button type="button" disabled={!enabled||loading||refreshing||loadedKey!==readKey||Boolean(sending)}
          onClick={()=>void pay(p)}
          className="min-h-12 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {sending?"Đang xử lý…":copy.label}
        </button>
      </article>;
    })}
    <Link href={"/groups/"+groupId+"/settlements?scope=personal"}
      className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
      Lịch sử và khoản đang chờ
    </Link>
  </section>;
}
export function SettlementCycleFinancePanel({groupId,cycleId,
  currentUserId,currentUserName,counterparts,requestedEnabled,
  bilateralEnabled,financialEngineEnabled,serverRevision,mode="bilateral"}:{
  groupId:string;cycleId:string;currentUserId:string;currentUserName:string;
  counterparts:Member[];requestedEnabled:boolean;bilateralEnabled:boolean;
  financialEngineEnabled:boolean;serverRevision:string;mode?:"bilateral"|"cash";
}){
  const people=[{id:currentUserId,name:currentUserName},...counterparts];
  const financeReady=financialEngineEnabled&&requestedEnabled;
  return <div className="space-y-3">
    {!requestedEnabled&&<p className="rounded-xl bg-secondary p-3 text-sm">Nhóm chưa bật quyết toán.</p>}
    {mode==="bilateral"&&!bilateralEnabled&&<p className="rounded-xl bg-secondary p-3 text-sm">
      Nhóm chưa bật bù nợ.
    </p>}
    {mode==="bilateral"&&bilateralEnabled&&counterparts.length>0&&
      <BilateralPairList key={currentUserId} groupId={groupId} cycleId={cycleId} me={currentUserId}
        counterparts={counterparts} people={people} enabled={financeReady&&bilateralEnabled} serverRevision={serverRevision}/>}
    {mode==="bilateral"&&bilateralEnabled&&counterparts.length===0&&
      <p className="rounded-xl bg-secondary p-3 text-sm">Chưa có người để bù nợ.</p>}
    {mode==="cash"&&requestedEnabled&&<BatchCashPanel key={currentUserId+":"+cycleId} groupId={groupId}
      cycleId={cycleId} userId={currentUserId} people={people} enabled={financeReady} serverRevision={serverRevision}/>}
  </div>;
}
