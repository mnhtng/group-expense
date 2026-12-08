"use client";
import { useEffect } from "react";
export function NotificationBootstrap(){
  useEffect(()=>{
    if("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js", {scope:"/"}).catch((error:unknown)=>{
        // Diagnostic only. Never log URLs, user data or push credentials.
        console.warn("[pwa] Service worker registration failed", error instanceof Error ? error.name : "UnknownError");
      });
    }
  },[]);
  return null;
}
