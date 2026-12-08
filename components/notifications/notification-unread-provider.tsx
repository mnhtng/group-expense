"use client";
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from "react";
import {usePathname} from "next/navigation";
import {mergeNotificationFeed} from "@/lib/notifications/merge-feed";

export type Notification={
  id:string;kind:string;title:string;body:string;href:string;
  readAt:string|null;createdAt:string;actorName:string;groupName:string;
  amountMinor?:string|null;direction?:"pay"|"receive"|null;
  periodStart?:string|null;periodEndInclusive?:string|null;
};
type Feed={unread:number|null;rows:Notification[];nextCursor:string|null;busy:boolean;loadingMore:boolean;mutating:boolean;error:string;
  refresh:()=>Promise<void>;loadMore:()=>Promise<void>;markRead:(id:string)=>Promise<boolean>;markAll:()=>Promise<boolean>;clearRead:()=>Promise<boolean>};
const UnreadContext=createContext<Feed|null>(null);
export function NotificationUnreadProvider({children}:{children:ReactNode}){
  const [unread,setUnread]=useState<number|null>(null);
  const [rows,setRows]=useState<Notification[]>([]);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [busy,setBusy]=useState(true);
  const [feedLoaded,setFeedLoaded]=useState(false);
  const [loadingMore,setLoadingMore]=useState(false);
  const [mutating,setMutating]=useState(false);
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  const mutation=useRef(false);
  const paging=useRef(false);
  const loadedOlder=useRef(false);
  const generation=useRef(0);
  const pathname=usePathname();
  const inInbox=pathname==="/activity";
  const request=useCallback(async(cursor?:string,force=false)=>{
    if(!force&&(mutation.current||paging.current))return;
    active.current?.abort();
    const controller=new AbortController();
    active.current=controller;
    const version=++generation.current;
    if(cursor){paging.current=true;setLoadingMore(true);}
    try{
      const limit=inInbox||cursor?20:1;
      const response=await fetch(`/api/notifications?limit=${limit}${cursor?"&cursor="+encodeURIComponent(cursor):""}`,
        {credentials:"same-origin",cache:"no-store",signal:controller.signal});
      if(!response.ok)throw Error("Không thể tải thông báo.");
      const data=await response.json();
      if(controller.signal.aborted||version!==generation.current)return;
      if(!Number.isSafeInteger(data.unreadCount)||data.unreadCount<0)throw Error("Không thể xác minh số thông báo chưa đọc.");
      setUnread(data.unreadCount);
      if(inInbox||cursor){
        setFeedLoaded(true);
        setRows(previous=>mergeNotificationFeed(previous,data.notifications,Boolean(cursor)));
        if(cursor){loadedOlder.current=true;setNextCursor(data.nextCursor??null);}
        else if(!loadedOlder.current)setNextCursor(data.nextCursor??null);
      }
      setError("");
    }catch(e){
      if(!controller.signal.aborted&&version===generation.current)setError(e instanceof Error?e.message:"Không thể tải thông báo.");
    }finally{
      if(version===generation.current){setBusy(false);paging.current=false;setLoadingMore(false);}
    }
  },[inInbox]);
  const refresh=useCallback(()=>request(),[request]);
  const loadMore=useCallback(async()=>{if(nextCursor)await request(nextCursor);},[request,nextCursor]);
  useEffect(()=>{
    let mounted=true;
    queueMicrotask(()=>{if(mounted)void refresh();});
    const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void refresh();},25000);
    const focus=()=>void refresh();
    window.addEventListener("focus",focus);
    return ()=>{mounted=false;window.clearInterval(timer);window.removeEventListener("focus",focus);
      active.current?.abort();generation.current++;paging.current=false;};
  },[refresh,pathname]);
  const mark=useCallback(async(id?:string)=>{
    if(mutation.current)return false;
    mutation.current=true;setMutating(true);
    active.current?.abort();generation.current++;paging.current=false;setLoadingMore(false);
    try{
      const response=await fetch(id?"/api/notifications/"+encodeURIComponent(id):"/api/notifications/read-all",
        {method:id?"PATCH":"POST",credentials:"same-origin",cache:"no-store"});
      if(!response.ok)throw Error("Không thể cập nhật thông báo.");
      const result=await response.json();
      // Use the committed server count, without waiting for a second GET.
      // Avoid a guessed decrement when another tab has already read the row.
      if(!Number.isSafeInteger(result.unreadCount)||result.unreadCount<0)
        throw Error("Không thể xác minh số thông báo chưa đọc.");
      setUnread(result.unreadCount);
      setError("");
      const now=new Date().toISOString();
      setRows(old=>old.map(row=>!id||row.id===id?{...row,readAt:row.readAt??now}:row));
      return true;
    }catch(e){
      setError(e instanceof Error?e.message:"Không thể cập nhật thông báo.");
      return false;
    }finally{mutation.current=false;setMutating(false);}
  },[]);
  const markRead=useCallback((id:string)=>mark(id),[mark]);
  const markAll=useCallback(()=>mark(),[mark]);
  const clearRead=useCallback(async()=>{
    if(mutation.current)return false;
    mutation.current=true;setMutating(true);
    active.current?.abort();generation.current++;paging.current=false;setLoadingMore(false);
    try{
      const response=await fetch("/api/notifications/read",{method:"DELETE",credentials:"same-origin",cache:"no-store"});
      if(!response.ok)throw Error("Không thể xóa thông báo đã đọc.");
      const result=await response.json();
      if(!Number.isSafeInteger(result.unreadCount)||result.unreadCount<0)
        throw Error("Không thể xác minh số thông báo chưa đọc.");
      setUnread(result.unreadCount);setError("");
      // The previous cursor may belong to a hidden entry. Reset and reload
      // the first page rather than merging dismissed entries back into it.
      loadedOlder.current=false;setNextCursor(null);setRows([]);setBusy(true);
      await request(undefined,true);
      return true;
    }catch(e){
      setError(e instanceof Error?e.message:"Không thể xóa thông báo đã đọc.");
      return false;
    }finally{mutation.current=false;setMutating(false);}
  },[request]);
  return <UnreadContext.Provider value={{unread,rows,nextCursor,busy:busy||(inInbox&&!feedLoaded&&!error),loadingMore,mutating,error,refresh,loadMore,markRead,markAll,clearRead}}>{children}</UnreadContext.Provider>;
}
export function useNotificationUnread(){
  const value=useContext(UnreadContext);
  if(!value)throw Error("NotificationUnreadProvider missing");
  return value;
}
