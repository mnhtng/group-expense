"use client";

import { useState, useSyncExternalStore } from "react";
import { installGuide } from "@/lib/pwa/install-support";

type Snapshot = {installed:boolean;dismissed:boolean;busy:boolean;secure:boolean;canPrompt:boolean};
type InstallController = {
  getSnapshot():Snapshot;
  subscribe(listener:()=>void):()=>void;
  dismiss():void;
  requestInstall():Promise<"accepted"|"dismissed"|"unavailable"|"error">;
};
declare global { interface Window { __groupExpenseInstall?:InstallController } }

const fallback:Snapshot={installed:false,dismissed:false,busy:false,secure:true,canPrompt:false};
const fallbackInstalled={...fallback,installed:true};
const fallbackInsecure={...fallback,secure:false};
const serverSnapshot=()=>null;
function getSnapshot(){
  if(window.__groupExpenseInstall)return window.__groupExpenseInstall.getSnapshot();
  // Manual guidance still works if the early script fails to load.
  if(!window.isSecureContext)return fallbackInsecure;
  const nav=navigator as Navigator & {standalone?:boolean};
  return nav.standalone||window.matchMedia("(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen), (display-mode: window-controls-overlay)").matches
    ?fallbackInstalled:fallback;
}
function subscribe(listener:()=>void){
  return window.__groupExpenseInstall?.subscribe(listener)??(()=>{});
}
const genericGuide="Hãy mở menu trình duyệt và chọn Cài đặt ứng dụng hoặc Thêm vào Màn hình chính nếu có. Dùng tab thường, không phải cửa sổ ẩn danh.";
function useInstall(){
  const state=useSyncExternalStore<Snapshot|null>(subscribe,getSnapshot,serverSnapshot);
  const [hint,setHint]=useState("");
  const guide=state?installGuide(navigator):null;
  async function install(){
    if(state?.busy)return;
    if(state?.canPrompt&&window.__groupExpenseInstall){
      setHint("");
      const result=await window.__groupExpenseInstall.requestInstall();
      if(result==="accepted")setHint("Đã gửi yêu cầu cài đặt. Hãy tìm biểu tượng Group Expense trên thiết bị.");
      else setHint(guide??genericGuide);
      return;
    }
    setHint(previous=>previous?"":guide??genericGuide);
  }
  return {state,guide,hint,install};
}

export function InstallBanner(){
  const {state,guide,hint,install}=useInstall();
  const [localDismissed,setLocalDismissed]=useState(false);
  if(!state||!state.secure||state.installed||state.dismissed||localDismissed||
     (!state.canPrompt&&!state.busy&&!guide&&!hint))return null;
  function dismiss(){
    window.__groupExpenseInstall?.dismiss();
    setLocalDismissed(true);
  }
  return <aside aria-label="Cài ứng dụng" className="install-banner shrink-0 border-b bg-secondary/70">
    <div className="install-banner-inner mx-auto flex max-w-2xl items-center gap-1">
      <p className="min-w-0 flex-1 truncate text-xs">Cài Group Expense</p>
      <button type="button" onClick={()=>void install()} disabled={state.busy}
        aria-label="Cài ứng dụng Group Expense"
        aria-expanded={state.canPrompt?undefined:Boolean(hint)}
        aria-controls={hint?"install-banner-hint":undefined}
        className="flex h-11 shrink-0 items-center px-2 text-xs font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:opacity-50">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mr-1.5 size-4">
          <path d="M12 3v12m-4-4 4 4 4-4M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>
        </svg>
        {state.busy?"Đang mở…":"Cài đặt"}
      </button>
      <button type="button" onClick={dismiss} aria-label="Đóng lời mời cài ứng dụng"
        className="flex size-11 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" aria-hidden="true" className="size-4"><path d="m6 6 12 12M18 6 6 18"/></svg>
      </button>
    </div>
    {hint&&<p id="install-banner-hint" role="status" className="install-banner-inner mx-auto max-w-2xl pb-3 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
  </aside>;
}

export function InstallSettings(){
  const {state,hint,install}=useInstall();
  if(!state)return null;
  return <section className="app-panel space-y-3" aria-label="Cài ứng dụng trên thiết bị">
    <h2 className="font-semibold">Cài ứng dụng</h2>
    {state.installed?<p className="app-caption">Bạn đang sử dụng Group Expense dưới dạng ứng dụng.</p>:
      !state.secure?<p className="app-caption">Cần kết nối HTTPS để cài ứng dụng.</p>:<>
        <p className="app-caption">Mở Group Expense trực tiếp từ màn hình chính hoặc máy tính.</p>
        <button type="button" className="app-action" disabled={state.busy} onClick={()=>void install()}
          aria-expanded={state.canPrompt?undefined:Boolean(hint)} aria-controls={hint?"install-settings-hint":undefined}>
          {state.busy?"Đang mở…":"Cài Group Expense"}
        </button>
        {hint&&<p id="install-settings-hint" className="app-caption leading-relaxed" role="status">{hint}</p>}
      </>}
  </section>;
}
