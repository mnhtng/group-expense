import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const source=readFileSync(new URL("../public/pwa-install.js",import.meta.url),"utf8");
const file=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
function fixture({secure=true,standalone=false,storage=new Map(),blockedStorage=false}={}){
  const window=new EventTarget(),document=new EventTarget(),media=new EventTarget();
  media.matches=standalone;
  Object.assign(window,{isSecureContext:secure,matchMedia:()=>media});
  const navigator={};
  const sessionStorage={getItem(key){if(blockedStorage)throw Error("blocked");return storage.get(key);},
    setItem(key,value){if(blockedStorage)throw Error("blocked");storage.set(key,value);}};
  runInNewContext(source,{window,document,navigator,sessionStorage});
  const controller=window.__groupExpenseInstall;
  const offer=(prompt=async()=>({outcome:"dismissed"}))=>{
    const event=new Event("beforeinstallprompt",{cancelable:true});
    event.prompt=prompt;window.dispatchEvent(event);return event;
  };
  return {window,document,media,controller,offer,storage};
}
test("early native event survives until UI subscribes; one tap consumes it synchronously",async()=>{
  const f=fixture();let calls=0,resolve;
  const event=f.offer(()=>{calls++;return new Promise(r=>{resolve=r});});
  assert.equal(event.defaultPrevented,true);
  assert.equal(f.controller.getSnapshot().canPrompt,true);
  let updates=0;const unsubscribe=f.controller.subscribe(()=>updates++);
  const pending=f.controller.requestInstall();
  assert.equal(calls,1);
  assert.equal(f.controller.getSnapshot().busy,true);
  assert.equal(await f.controller.requestInstall(),"unavailable");
  resolve({outcome:"dismissed"});
  assert.equal(await pending,"dismissed");
  assert.equal(f.controller.getSnapshot().busy,false);
  assert.equal(f.controller.getSnapshot().canPrompt,false);
  assert.ok(updates>=2);unsubscribe();
  assert.equal(await f.controller.requestInstall(),"unavailable");
});
test("dismiss banner preserves install action in settings and a new event enables retry",async()=>{
  const f=fixture();f.offer();
  f.controller.dismiss();
  assert.equal(f.controller.getSnapshot().dismissed,true);
  assert.equal(f.controller.getSnapshot().canPrompt,true);
  assert.equal(await f.controller.requestInstall(),"dismissed");
  f.offer(async()=>({outcome:"accepted"}));
  assert.equal(await f.controller.requestInstall(),"accepted");
  f.window.dispatchEvent(new Event("appinstalled"));
  assert.equal(f.controller.getSnapshot().installed,true);
  assert.equal(f.controller.getSnapshot().canPrompt,false);
  assert.equal(f.offer().defaultPrevented,false);
  assert.equal(fixture({storage:f.storage}).controller.getSnapshot().dismissed,true);
});
test("old prompt implementations use userChoice; failure returns to retryable state",async()=>{
  const f=fixture();
  const e=new Event("beforeinstallprompt",{cancelable:true});
  e.prompt=async()=>undefined;e.userChoice=Promise.resolve({outcome:"accepted"});
  f.window.dispatchEvent(e);
  assert.equal(await f.controller.requestInstall(),"accepted");
  f.offer(async()=>{throw Error("denied")});
  assert.equal(await f.controller.requestInstall(),"error");
  assert.equal(f.controller.getSnapshot().busy,false);
  f.offer();assert.equal(await f.controller.requestInstall(),"dismissed");
});
test("insecure or installed contexts never intercept native events",async()=>{
  for(const f of [fixture({secure:false}),fixture({standalone:true})]){
    assert.equal(f.offer().defaultPrevented,false);
    assert.equal(await f.controller.requestInstall(),"unavailable");
  }
  const f=fixture({blockedStorage:true});f.offer();f.controller.dismiss();
  assert.equal(f.controller.getSnapshot().canPrompt,true);
  f.media.matches=true;f.media.dispatchEvent(new Event("change"));
  assert.equal(f.controller.getSnapshot().installed,true);
  assert.equal(f.controller.getSnapshot().canPrompt,false);
});
test("root captures install before hydration, registers worker publicly and settings remains available",()=>{
  const root=file("app/layout.tsx"),auth=file("app/(app)/layout.tsx"),settings=file("app/(app)/settings/page.tsx");
  assert.ok(root.includes('src="/pwa-install.js?v=2" strategy="beforeInteractive"'));
  assert.ok(root.includes("<NotificationBootstrap/>"));
  assert.ok(!auth.includes("<NotificationBootstrap/>"));
  assert.ok(settings.includes("<InstallSettings/>"));
  assert.ok(file("components/notifications/notification-bootstrap.tsx").includes('register("/sw.js", {scope:"/"})'));
  assert.ok(file("public/sw.js").includes('cache.add("/offline.html")'));
});
