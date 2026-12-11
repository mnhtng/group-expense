"use client";

import {useId,useState,type ReactNode} from "react";

/** Keep the subtree mounted so refreshing progress does not reset its UI state. */
export function CycleProgressDisclosure({label,children}:{label:string;children:ReactNode}){
  const [open,setOpen]=useState(false);
  const contentId=useId();
  return <div className="rounded-xl border p-3">
    <button type="button" aria-expanded={open} aria-controls={contentId}
      onClick={()=>setOpen(value=>!value)}
      className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-semibold">
      <span>{label}</span>
      <span aria-hidden="true" className="shrink-0 text-muted-foreground">{open?"−":"+"}</span>
    </button>
    <div id={contentId} hidden={!open}>
      <div className="mt-3">{children}</div>
    </div>
  </div>;
}
