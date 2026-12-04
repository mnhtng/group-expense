"use client";
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {usePathname} from "next/navigation";

const UnreadContext=createContext<{unread:number;refresh:()=>Promise<void>}|null>(null);

export function NotificationUnreadProvider({children}:{children:ReactNode}){
  const [unread,setUnread]=useState(0);
  const active=useRef<AbortController|null>(null);
  const pathname=usePathname();
  const refresh=useCallback(async()=>{
    active.current?.abort();
    const controller=new AbortController();
    active.current=controller;
    try{
      const response=await fetch("/api/notifications?limit=1",{credentials:"same-origin",cache:"no-store",signal:controller.signal});
      if(!response.ok)return;
      const data=await response.json();
      if(!controller.signal.aborted&&active.current===controller)setUnread(data.unreadCount??0);
    }catch{/* Keep last confirmed count until the next successful read. */}
  },[]);
  useEffect(()=>{
    let mounted=true;
    queueMicrotask(()=>{if(mounted)void refresh();});
    const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void refresh();},25000);
    const focus=()=>void refresh();
    window.addEventListener("focus",focus);
    return ()=>{mounted=false;window.clearInterval(timer);window.removeEventListener("focus",focus);active.current?.abort();};
  },[refresh,pathname]);
  return <UnreadContext.Provider value={{unread,refresh}}>{children}</UnreadContext.Provider>;
}

export function useNotificationUnread(){
  const value=useContext(UnreadContext);
  if(!value)throw Error("NotificationUnreadProvider missing");
  return value;
}
