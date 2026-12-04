"use client";
import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";

export function AutomaticZeroReconciliation({groupId,cycleId}:{groupId:string;cycleId:string}){
  const router=useRouter();
  const [failed,setFailed]=useState(false);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let active=true;
    // Do not abort a mutation on navigation; the server finishes atomically.
    // StrictMode, repeated entry and concurrent clients are idempotent.
    void fetch("/api/groups/"+groupId+"/settlement-cycle/cycles/"+cycleId+"/automatic-zero",{
      method:"POST",credentials:"same-origin",cache:"no-store",
    }).then(async response=>{
      if(!response.ok)throw Error("Reconciliation failed");
      const result=await response.json() as {applied:number;completed:boolean;invoicesCompleted?:number};
      if(!active)return;
      setFailed(false);
      if(result.applied>0||result.completed||(result.invoicesCompleted??0)>0)router.refresh();
    }).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[groupId,cycleId,revision,router]);
  return failed?<p role="status" className="app-caption">Chưa kiểm tra được bù trừ tự động.{" "}
    <button type="button" className="underline" onClick={()=>setRevision(v=>v+1)}>Thử lại</button>
  </p>:null;
}
