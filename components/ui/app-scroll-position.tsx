"use client";
import {useEffect,useRef} from "react";
import {usePathname,useSearchParams} from "next/navigation";

/** Reset the inner scrollport for real route changes, not financial refreshes.
 * An explicit hash wins; leave same-route back/forward scroll to the browser. */
export function AppScrollPosition(){
  const pathname=usePathname();
  const query=useSearchParams().toString();
  const previous=useRef<string|null>(null);
  useEffect(()=>{
    const key=pathname+"?"+query;
    if(previous.current===key)return;
    const initial=previous.current===null;
    previous.current=key;
    const frame=requestAnimationFrame(()=>{
      const hash=window.location.hash.slice(1);
      if(hash){
        try{document.getElementById(decodeURIComponent(hash))?.scrollIntoView({block:"start"});}catch{}
      }else if(!initial)document.getElementById("app-content")?.scrollTo({top:0});
    });
    return ()=>cancelAnimationFrame(frame);
  },[pathname,query]);
  return null;
}
