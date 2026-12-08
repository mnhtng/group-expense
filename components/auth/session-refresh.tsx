"use client";
import {useEffect} from "react";
import {refreshBrowserSession,SESSION_REFRESH_INTERVAL_MS} from "@/lib/auth/browser-session";

export function SessionRefresh(){
  useEffect(()=>{
    let running:AbortController|null=null;
    let lastAttempt=-Infinity;
    function check(){
      if(document.visibilityState!=="visible"||!navigator.onLine||running)return;
      if(Date.now()-lastAttempt<SESSION_REFRESH_INTERVAL_MS)return;
      lastAttempt=Date.now();
      const controller=new AbortController();
      running=controller;
      // Never turn a temporary network/server failure into an automatic sign-out.
      void refreshBrowserSession(fetch,controller.signal).catch(()=>{}).finally(()=>{
        if(running===controller)running=null;
      });
    }
    function onOnline(){
      lastAttempt=-Infinity;
      check();
    }
    function onVisibility(){
      if(document.visibilityState==="visible")check();
    }
    check();
    const timer=window.setInterval(check,SESSION_REFRESH_INTERVAL_MS);
    window.addEventListener("focus",check);
    window.addEventListener("pageshow",check);
    window.addEventListener("online",onOnline);
    document.addEventListener("visibilitychange",onVisibility);
    return ()=>{
      window.clearInterval(timer);
      window.removeEventListener("focus",check);
      window.removeEventListener("pageshow",check);
      window.removeEventListener("online",onOnline);
      document.removeEventListener("visibilitychange",onVisibility);
      running?.abort();
    };
  },[]);
  return null;
}
