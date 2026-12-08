import {test} from "node:test";
import assert from "node:assert/strict";
import {refreshBrowserSession} from "../lib/auth/browser-session.ts";
const run=async(data)=>{
  const calls=[];
  await refreshBrowserSession(async(url,init)=>{
    calls.push({url,init});
    return new Response(JSON.stringify(data),{status:200});
  },new AbortController().signal);
  return calls;
};
test("only a due authenticated session triggers the same-origin cookie refresh POST",async()=>{
  for(const value of [null,{session:{id:"abc"},needsRefresh:false},{needsRefresh:true}]){
    assert.equal((await run(value)).length,1);
  }
  const calls=await run({session:{id:"abc"},needsRefresh:true});
  assert.equal(calls.length,2);
  assert.equal(calls[1].url,"/api/auth/get-session");
  assert.equal(calls[1].init.method,"POST");
  assert.equal(calls[1].init.credentials,"same-origin");
  assert.equal(calls[1].init.cache,"no-store");
});
test("refresh does not retry or log out on network error or server failure",async()=>{
  let calls=0;
  await refreshBrowserSession(async()=>{calls++;return new Response("",{status:503});},new AbortController().signal);
  assert.equal(calls,1);
});
