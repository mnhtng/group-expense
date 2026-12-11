/**
 * RR-002: REAL Chromium/WebKit browser E2E, including simulated phone viewports.
 * All synthetic fixture financial writes are restricted to throwaway CI PG17.
 * NO production/staging/Neon connections or financial release overrides.
 *
 * Physical iOS/Android devices and installed-PWA behavior require an
 * independent manual/device-farm signoff; emulation is not that evidence.
 */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {mkdir} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {test} from "node:test";
import {fixtureDatabaseUrl} from "../db/rr004-local-runtime.mjs";
import {seedHistoricalCycleSettings} from "./helpers/settlement-history.mjs";

const ONLY_DB="postgresql://test:test@localhost:5432/group_expense";
const ORIGIN="http://localhost:3112";
function guard(env=process.env){
  if(env.CI!=="true"||env.RR002_TEST_ONLY!=="isolated-pg17"||
     env.DATABASE_URL!==ONLY_DB||env.BETTER_AUTH_URL!==ORIGIN||
     !env.RR002_PLAYWRIGHT_ENTRY?.startsWith("/")||
     !env.RR002_PLAYWRIGHT_ENTRY.endsWith("/playwright/index.mjs"))
    throw Error("RR-002 refuses a non-disposable database, missing browser or unexpected origin");
  for(const flag of ["BN004_TEST_ONLY","BN006_TEST_ONLY","SC005_TEST_ONLY",
    "SC009_TEST_ONLY","SC007_TEST_ONLY"]){
    if(env[flag])throw Error("RR-002 does not enable finance test write flags");
  }
}
guard(); // MUST precede any DB connection, Next.js startup or browser load.
const playwright=await import(pathToFileURL(process.env.RR002_PLAYWRIGHT_ENTRY).href);
const pg=(await import("pg")).default;
const pool=new pg.Pool({connectionString:fixtureDatabaseUrl(),max:4});
const port=3112;
const password="RR002-synthetic-password-123!";
const day=n=>{
  const date=new Date();
  date.setUTCHours(12,0,0,0);
  date.setUTCDate(date.getUTCDate()+n);
  return date.toISOString().slice(0,10);
};
const pathFor=(gid,cycle)=>"/groups/"+gid+"/cycles"+(cycle?"/"+cycle:"");
const apiFor=(gid,cycle)=>"/api/groups/"+gid+"/settlement-cycle/cycles"+
  (cycle?"/"+cycle:"");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function waitForServer(proc){
  for(let i=0;i<120;i++){
    assert.equal(proc.exitCode,null,"Next server terminated during RR-002 setup");
    try{
      const r=await fetch(ORIGIN+"/sign-in",{signal:AbortSignal.timeout(1200)});
      if(r.ok)return;
    }catch{}
    await sleep(500);
  }
  throw Error("RR-002 Next production server never started");
}
async function send(user,method,url,data){
  const response=await user.context.request.fetch(ORIGIN+url,{
    method,headers:{origin:ORIGIN,...(data?{"content-type":"application/json"}:{})},
    ...(data?{data}:{}),timeout:20000,
  });
  let body=null;
  try{body=await response.json();}catch{}
  return {response,body};
}
// Observe a real browser POST without hiding Playwright click/actionability
// errors behind a shorter response timeout. The listener is armed BEFORE
// the actual user click and catches even responses that finish during click().
async function observeBrowserPost(page,path,activate,timeout=20000){
  let observed=null;
  let notify=null;
  const recordResponse=response=>{
    if(response.request().method()==="POST"&&
       new URL(response.url()).pathname===path){
      observed=response;
      if(notify)notify(response);
    }
  };
  page.on("response",recordResponse);
  try{
    // This must settle (or fail with Playwright's actionable click call log)
    // BEFORE the HTTP wait starts. Promise.all would hide a pending click.
    await activate();
    if(observed)return observed;
    let timer;
    try{
      return await new Promise((resolve,reject)=>{
        notify=resolve;
        timer=setTimeout(()=>reject(new Error(
          "RR-002 timed out awaiting browser POST response after a completed click: "+
          path)),timeout);
      });
    }finally{clearTimeout(timer);}
  }finally{page.off("response",recordResponse);}
}
async function must(user,method,path,body,expected=200){
  const {response,body:payload}=await send(user,method,path,body);
  assert.equal(response.status(),expected,method+" "+path+" => "+response.status()+
    " expected "+expected+"; "+JSON.stringify(payload)?.slice(0,150));
  return payload;
}
async function userFor(browser,options,tag){
  const context=await browser.newContext({...options,baseURL:ORIGIN,
    acceptDownloads:true,serviceWorkers:"allow"});
  const email="rr002-"+tag+"-"+randomUUID()+"@example.test";
  // Keep real Better Auth rate limiting ON. A disposable runner creates
  // several users from one loopback IP; wait for its advertised cooldown
  // instead of spoofing identity or weakening the product auth policy.
  let response;
  for(let attempt=0;attempt<6;attempt++){
    response=await context.request.post(ORIGIN+"/api/auth/sign-up/email",{
      headers:{origin:ORIGIN},
      data:{name:"RR002 "+tag,email,password},
      timeout:20000,
    });
    if(response.status()!==429)break;
    if(attempt===5)break;
    const cooldown=response.headers()["x-retry-after"] ??
      response.headers()["retry-after"] ?? "10";
    const seconds=Number(cooldown);
    await sleep(Number.isFinite(seconds)&&seconds>=0
      ?Math.min(31000,Math.max(11000,Math.ceil(seconds*1000)+1000))
      :11000);
  }
  assert.equal(response.status(),200,
    "Better Auth synthetic signup must succeed without disabling rate limiting");
  const payload=await response.json();
  assert.ok(payload.user?.id,"Better Auth user ID");
  assert.ok((await context.cookies(ORIGIN)).some(c=>c.name.includes("session_token")),
    "Browser context must hold a real session cookie");
  return {context,page:await context.newPage(),id:payload.user.id,name:"RR002 "+tag};
}
async function seedSyntheticSources(groupId,ownerId,otherId,occurredOn){
  // Intentionally write synthetic original invoice/obligation rows ONLY to
  // this throwaway CI DB, never on Neon. 52 extra sources exercise 50-row UI paging.
  await pool.query(
    "INSERT INTO expenses(id,group_id,payer_id,created_by,title,occurred_on,total_minor) "+
    "SELECT gen_random_uuid(),$1,$2,$2,'RR002 Bulk '||g::text,$3::date,1000 "+
    "FROM generate_series(1,52) AS g",
    [groupId,ownerId,occurredOn]);
  await pool.query(
    "INSERT INTO expense_items(id,expense_id,group_id,position,name,quantity,unit_price_minor,amount_minor) "+
    "SELECT gen_random_uuid(),id,group_id,0,'Synthetic bulk',1,1000,1000 "+
    "FROM expenses WHERE group_id=$1 AND title LIKE 'RR002 Bulk %'",[groupId]);
  await pool.query(
    "INSERT INTO expense_item_shares(item_id,group_id,user_id,amount_minor) "+
    "SELECT i.id,i.group_id,$2,1000 FROM expense_items i "+
    "JOIN expenses e ON e.id=i.expense_id WHERE e.group_id=$1 "+
    "AND e.title LIKE 'RR002 Bulk %'",[groupId,otherId]);
  await pool.query(
    "INSERT INTO obligations(id,group_id,expense_id,expense_version,debtor_id,creditor_id,amount_minor) "+
    "SELECT gen_random_uuid(),group_id,id,1,$2,$3,1000 FROM expenses "+
    "WHERE group_id=$1 AND title LIKE 'RR002 Bulk %'",[groupId,otherId,ownerId]);
  await pool.query(
    "INSERT INTO obligation_sources(id,obligation_id,expense_item_id,item_name,amount_minor) "+
    "SELECT gen_random_uuid(),o.id,i.id,'Synthetic bulk',1000 FROM obligations o "+
    "JOIN expense_items i ON i.expense_id=o.expense_id "+
    "JOIN expenses e ON e.id=o.expense_id WHERE o.group_id=$1 "+
    "AND e.title LIKE 'RR002 Bulk %'",[groupId]);
}
async function originalBalance(groupId){
  const r=await pool.query(
    "SELECT (SELECT count(*)::int FROM obligations WHERE group_id=$1) AS obligations, "+
    "(SELECT coalesce(sum(amount_minor),0)::text FROM obligations WHERE group_id=$1) AS original, "+
    "(SELECT count(*)::int FROM settlements WHERE group_id=$1) AS cash_requests, "+
    "(SELECT count(*)::int FROM group_settlement_bilateral_applications WHERE group_id=$1) AS noncash_docs, "+
    "(SELECT count(*)::int FROM settlement_allocations WHERE group_id=$1) AS cash_allocations",
    [groupId]);
  return r.rows[0];
}
async function capture(page,project,label){
  await mkdir("rr002-artifacts",{recursive:true});
  // Playwright images cannot exceed 32767 physical pixels in either
  // dimension. The 55-source ledger can be very tall on a DPR=3 iPhone.
  // Preserve a useful viewport screenshot instead of failing the test.
  const size=await page.evaluate(()=>({
    height:Math.max(document.documentElement.scrollHeight,document.body.scrollHeight),
    width:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),
    dpr:window.devicePixelRatio||1,
  }));
  const fullPage=size.height*size.dpr<30000&&size.width*size.dpr<30000;
  await page.screenshot({path:"rr002-artifacts/"+project+"-"+label+".png",
    fullPage,animations:"disabled",timeout:20000});
}
// Read-only hit-test probe for the focus/overlay hypothesis. It never
// changes navigation, click dispatch, keyboard focus, browser auth or money.
async function installSnapshotPointerProbe(page){
  await page.evaluate(()=>{
    const events=[];
    const types=["pointerdown","mousedown","focusin","focusout",
      "pointerup","mouseup","click"];
    const label=node=>{
      if(!(node instanceof Element))return "other";
      if(node.closest(".app-bottom-nav"))return "bottom-nav";
      if(node.closest("button")?.textContent
        ?.includes("Chốt số liệu"))return "lock-button";
      if(node.closest('input[type="checkbox"]'))return "checkbox";
      if(node.closest("button"))return "other-button";
      if(node.closest("main"))return "main";
      return node.tagName.toLowerCase();
    };
    const metrics=node=>{
      if(!(node instanceof Element))return null;
      const rect=node.getBoundingClientRect();
      const style=getComputedStyle(node);
      return {top:Math.round(rect.top),bottom:Math.round(rect.bottom),
        height:Math.round(rect.height),display:style.display,
        pointerEvents:style.pointerEvents,zIndex:style.zIndex};
    };
    const capture=event=>{
      const nav=document.querySelector(".app-bottom-nav");
      const lock=[...document.querySelectorAll("button")].find(button=>
        button.textContent?.includes("Chốt số liệu"));
      const pointer=event instanceof MouseEvent;
      const x=pointer?Math.round(event.clientX):null;
      const y=pointer?Math.round(event.clientY):null;
      events.push({type:event.type,target:label(event.target),
        focused:label(document.activeElement),
        x,y,hit:pointer?label(document.elementFromPoint(x,y)):null,
        nav:metrics(nav),lock:metrics(lock)});
      if(events.length>24)events.shift();
    };
    for(const type of types)document.addEventListener(type,capture,true);
    globalThis.__rr002PointerProbe={
      events,
      snapshot:()=>({events:[...events],viewport:{
        width:innerWidth,height:innerHeight,scrollY:Math.round(scrollY)}}),
      stop:()=>{for(const type of types)
        document.removeEventListener(type,capture,true);},
    };
  });
}
async function assertTapTarget(locator,name){
  const rect=await locator.boundingBox();
  assert.ok(rect && rect.height>=44-0.5,
    name+" must have >=44 CSS px height; got "+(rect?.height??"missing"));
}
async function noHorizontalOverflow(page,name){
  const dims=await page.evaluate(()=>{
    const root=document.documentElement, body=document.body;
    const y=window.scrollY;
    window.scrollTo(99999,y);
    const scrollX=window.scrollX;
    window.scrollTo(0,y);
    const client=root.clientWidth;
    const outside=[...document.querySelectorAll(".app-page, .app-header, .app-panel, .app-list, .app-list-row, .app-segments, .app-segment, .app-action, .app-page input:not([type=hidden]), .app-page select, .app-page textarea")]
      .filter(el=>el.getClientRects().length && getComputedStyle(el).visibility!=="hidden")
      .map(el=>({tag:el.tagName,label:(el.getAttribute("aria-label")||el.className||"").toString().slice(0,120),left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}))
      .filter(rect=>rect.left< -2||rect.right>client+2);
    return {scroll:root.scrollWidth,bodyScroll:body.scrollWidth,client,scrollX,outside};
  });
  assert.ok(dims.scroll<=dims.client+2&&dims.bodyScroll<=dims.client+2&&Math.abs(dims.scrollX)<=1&&dims.outside.length===0,
    name+" horizontal overflow "+JSON.stringify(dims));
}
async function scenario(engine,project,options,actors){
  const browser=await engine.launch({headless:true});
  const users=[];
  const create=async tag=>{
    // Reuse one actual server-issued Better Auth identity per human role
    // across independent browser profiles. Every scenario creates a NEW
    // browser context with its own cookie jar and NEW isolated group.
    // We do not spoof tokens or relax signup rate limits.
    const actor=actors[tag];
    assert.ok(actor,"missing signed fixture actor: "+tag);
    const context=await browser.newContext({...options,baseURL:ORIGIN,
      acceptDownloads:true,serviceWorkers:"allow",storageState:actor.storageState});
    const u={context,page:await context.newPage(),id:actor.id,name:actor.name};
    users.push(u);
    return u;
  };
  try{
    // Anonymous deep link never renders private financial content.
    const anonymous=await browser.newContext({...options,baseURL:ORIGIN});
    const anonymousPage=await anonymous.newPage();
    await anonymousPage.goto(ORIGIN+"/groups?tab=recent");
    await anonymousPage.getByRole("heading",{name:"Đăng nhập"}).waitFor();
    assert.ok(anonymousPage.url().includes("/sign-in"));
    await anonymous.close();

    const owner=await create("owner");
    const other=await create("counterparty");
    const admin=await create("admin");
    const outsider=await create("outsider");

    // Mobile redesign: a real browser creates a group and an expense through
    // separate screens, retains both form steps, then verifies stored money.
    await owner.page.goto(ORIGIN+"/groups");
    await noHorizontalOverflow(owner.page,project+" groups list");
    await owner.page.getByRole("link",{name:"Tạo nhóm",exact:true}).click();
    await owner.page.waitForURL("**/groups/new");
    const uiGroupName="RR002 mobile "+randomUUID().slice(0,8)+" "+"W".repeat(90);
    await owner.page.getByLabel("Tên nhóm",{exact:true}).fill(uiGroupName);
    const groupPost=await observeBrowserPost(owner.page,"/api/groups",
      ()=>owner.page.getByRole("button",{name:"Tạo nhóm",exact:true}).click());
    assert.equal(groupPost.status(),201);
    const uiGroupId=(await groupPost.json()).id;
    await owner.page.waitForURL("**/groups/"+uiGroupId);
    await owner.page.getByRole("heading",{name:uiGroupName,exact:true}).waitFor();
    await noHorizontalOverflow(owner.page,project+" group home long name");
    for(const member of [other,admin])await pool.query(
      "INSERT INTO group_members(group_id,user_id,role) VALUES($1,$2,'member')",
      [uiGroupId,member.id]);
    await owner.page.getByRole("link",{name:"Thêm khoản",exact:true}).click();
    await owner.page.locator('form[data-ready="true"]').waitFor();
    await owner.page.getByRole("button",{name:"Hủy",exact:true}).waitFor();
    await owner.page.getByLabel("Tên khoản chi",{exact:true}).fill("RR002 chia tiền lẻ");
    await owner.page.getByRole("button",{name:"Hủy",exact:true}).click();
    await owner.page.getByRole("group",{name:"Bỏ khoản chi chưa lưu?"}).getByRole("button",{name:"Hủy",exact:true}).click();
    assert.equal(await owner.page.getByLabel("Tên khoản chi",{exact:true}).inputValue(),"RR002 chia tiền lẻ");
    await owner.page.getByRole("button",{name:"Thêm ghi chú",exact:true}).click();
    await owner.page.getByLabel("Ghi chú",{exact:true}).fill("Giữ nội dung khi đổi bước");
    await owner.page.getByRole("button",{name:"Tiếp",exact:true}).click();
    await owner.page.getByLabel("Tên món 1",{exact:true}).fill("Bữa tối");
    assert.equal(await owner.page.getByLabel("Đơn giá (VND)",{exact:true}).inputValue(),"");
    assert.equal(await owner.page.getByLabel("Đơn giá (VND)",{exact:true}).getAttribute("placeholder"),null);
    await owner.page.getByLabel("Đơn giá (VND)",{exact:true}).fill("100001");
    await owner.page.getByRole("button",{name:"Thông tin",exact:true}).click();
    assert.equal(await owner.page.getByLabel("Tên khoản chi",{exact:true}).inputValue(),"RR002 chia tiền lẻ");
    assert.equal(await owner.page.getByLabel("Ghi chú",{exact:true}).inputValue(),"Giữ nội dung khi đổi bước");
    await owner.page.getByRole("button",{name:"Tiếp",exact:true}).click();
    assert.equal(await owner.page.getByLabel("Tên món 1",{exact:true}).inputValue(),"Bữa tối");
    assert.equal(await owner.page.getByLabel("Đơn giá (VND)",{exact:true}).inputValue(),"100001");
    await noHorizontalOverflow(owner.page,project+" split form");
    const expensePost=await observeBrowserPost(owner.page,"/api/groups/"+uiGroupId+"/expenses",
      ()=>owner.page.getByRole("button",{name:"Tạo khoản chi",exact:true}).click());
    assert.equal(expensePost.status(),201,"two-step form must commit a real expense");
    await owner.page.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
    const uiExpenseId=new URL(owner.page.url()).pathname.split("/").at(-1);
    await owner.page.getByRole("heading",{name:"RR002 chia tiền lẻ",exact:true}).waitFor();
    // Real browser history, not a direct reload of the create form.
    await owner.page.goBack();
    await owner.page.waitForURL("**/groups/"+uiGroupId);
    await owner.page.getByRole("link",{name:"Thêm khoản",exact:true}).click();
    await owner.page.locator('form[data-ready="true"]').waitFor();
    assert.equal(await owner.page.getByLabel("Tên khoản chi",{exact:true}).inputValue(),"");
    await owner.page.getByLabel("Tên khoản chi",{exact:true}).fill("Back regression");
    await owner.page.getByRole("button",{name:"Tiếp",exact:true}).click();
    assert.equal(await owner.page.getByLabel("Tên món 1",{exact:true}).inputValue(),"");
    assert.equal(await owner.page.getByLabel("Đơn giá (VND)",{exact:true}).inputValue(),"");
    assert.equal(await owner.page.getByRole("button",{name:"Tạo khoản chi",exact:true}).isEnabled(),true);
    assert.equal(await owner.page.getByRole("button",{name:"Đang lưu...",exact:true}).count(),0);
    await owner.page.goto(ORIGIN+"/groups/"+uiGroupId+"/expenses/"+uiExpenseId);
    await owner.page.getByRole("link",{name:"Các món",exact:true}).click();
    await owner.page.getByText("Bữa tối",{exact:true}).waitFor();
    const stored=await pool.query(
      "SELECT e.total_minor::text,e.notes,(SELECT sum(s.amount_minor)::text FROM expense_items i JOIN expense_item_shares s ON s.item_id=i.id WHERE i.expense_id=e.id) AS shares FROM expenses e WHERE e.id=$1",
      [uiExpenseId]);
    assert.deepEqual(stored.rows[0],{total_minor:"100001",notes:"Giữ nội dung khi đổi bước",shares:"100001"});
    if(project.includes("phone")){
      const viewport=owner.page.viewportSize();
      await owner.page.setViewportSize({width:320,height:844});
      await noHorizontalOverflow(owner.page,project+" narrow screen");
      await capture(owner.page,project,"mobile-expense");
      await owner.page.setViewportSize(viewport);
    }

    // Verify real authenticated routes at mobile widths, including the two
    // screens reported in production. Do not rely solely on clipped root width.
    if(project.includes("phone")){
      const viewport=owner.page.viewportSize();
      const base="/groups/"+uiGroupId;
      for(const route of ["/groups",base,base+"?invoices=all",base+"/debts?tab=all",base+"/cycles",base+"/manage",base+"/expenses/"+uiExpenseId,"/debts","/activity","/settings"]){
        await owner.page.goto(ORIGIN+route);
        await owner.page.locator(".app-page h1").first().waitFor();
        for(const width of (route==="/groups"||route===base?[320,375,390,430]:[320,390])){
          await owner.page.setViewportSize({width,height:844});
          await noHorizontalOverflow(owner.page,project+" "+route+" "+width+"px");
        }
      }
      await owner.page.setViewportSize(viewport);
    }

    await owner.page.goto(ORIGIN+"/groups/"+uiGroupId+"/expenses/new");
    // Direct document navigation (WebKit) can expose SSR inputs before React
    // is ready. Wait for the actual application hydration contract on every entry.
    await owner.page.locator('form[data-ready="true"]').waitFor();
    assert.equal(await owner.page.getByLabel("Tên khoản chi",{exact:true}).inputValue(),"");
    await owner.page.getByLabel("Tên khoản chi",{exact:true}).fill("Fresh form test");
    await owner.page.getByRole("button",{name:"Tiếp",exact:true}).click();
    assert.equal(await owner.page.getByLabel("Tên món 1",{exact:true}).inputValue(),"");
    assert.equal(await owner.page.getByLabel("Đơn giá (VND)",{exact:true}).inputValue(),"");
    assert.match(await owner.page.getByText("Tổng khoản chi",{exact:true}).locator("..").innerText(),/0\s*₫/);

    // Explicit cancel discards a never-submitted form, not a committed invoice.
    await owner.page.getByRole("button",{name:"Hủy",exact:true}).click();
    await owner.page.getByRole("button",{name:"Bỏ khoản chi",exact:true}).click();
    await owner.page.waitForURL("**/groups/"+uiGroupId);
    await owner.page.getByRole("link",{name:"Tất cả",exact:true}).click();
    await owner.page.waitForURL("**?invoices=all");
    await owner.page.getByText("RR002 chia tiền lẻ",{exact:true}).waitFor();
    assert.equal((await pool.query("SELECT count(*)::int n FROM expenses WHERE group_id=$1",[uiGroupId])).rows[0].n,1);
    const made=await must(owner,"POST","/api/groups",{
      name:"RR002 isolated synthetic group"},201);
    const groupId=made.id;
    assert.match(groupId,/^[0-9a-f-]{36}$/);
    for(const [id,role] of [[other.id,"member"],[admin.id,"admin"]]){
      await pool.query(
        "INSERT INTO group_members(group_id,user_id,role) VALUES($1,$2,$3)",
        [groupId,id,role]);
    }
    await seedHistoricalCycleSettings(pool,groupId,owner.id,day(-20)+"T00:00:00Z");
    // The real session enables bilateral metadata on a historical opt-in;
    // this appends a fresh audit event without changing the activation epoch.
    await must(owner,"PATCH","/api/groups/"+groupId+
      "/settlement-cycle/settings",{
        expectedVersion:1,requestedEnabled:true,
        requestedBilateralNetting:true});
    await owner.page.goto(ORIGIN+"/groups/"+groupId+"/cycles");
    await owner.page.getByRole("link",{name:"Cài đặt quyết toán",exact:true}).click();
    await owner.page.waitForURL("**/manage?section=cycle");
    await owner.page.getByRole("heading",{name:"Cấu hình quyết toán",exact:true}).waitFor();
    assert.equal(await owner.page.getByRole("checkbox",{
      name:/Bật quyết toán/
    }).isChecked(),true);
    assert.equal(await owner.page.getByRole("checkbox",{
      name:/Cho phép bù nợ/
    }).isChecked(),true);
    await owner.page.getByText("Thanh toán chưa hoạt động",{exact:true}).first().waitFor();
    await noHorizontalOverflow(owner.page,project+" manage");
    await admin.page.goto(ORIGIN+"/groups/"+groupId+"/manage?section=cycle");
    assert.equal(await admin.page.getByRole("heading",{
      name:"Cấu hình quyết toán",exact:true}).count(),0,
      "Group admin cannot manage cycle rights without explicit delegation");

    // Backdated manual schedule is a synthetic CI-only fixture. The real
    // settings/schedule validation still rejects such a request in production.
    const revision=randomUUID();
    await pool.query(
      "INSERT INTO group_settlement_schedule_heads(group_id,updated_by) VALUES($1,$2)",
      [groupId,owner.id]);
    await pool.query(
      "INSERT INTO group_settlement_schedule_revisions "+
      "(id,group_id,version,frequency,time_zone,anchor_date,effective_at,created_by) "+
      "VALUES($1,$2,1,'manual','UTC',$3,$4,$5)",
      [revision,groupId,day(-14),day(-14)+"T00:00:00Z",owner.id]);

    const cyclesApi=apiFor(groupId);
    const created=await must(owner,"POST",cyclesApi,{
      expectedScheduleVersion:1,requestKey:randomUUID(),
      startDate:day(-10),endDate:day(-6)},201);
    const cycleId=created.cycle.id;
    const detail=pathFor(groupId,cycleId);

    // Two distinct historic MANUAL revisions before WEEKLY reproduce the
    // production-only UI bug: the technical window selector must not appear.
    const secondManualRevision=randomUUID();
    const weeklyRevision=randomUUID();
    await pool.query(
      "UPDATE group_settlement_schedule_heads SET version=3 WHERE group_id=$1",
      [groupId]);
    await pool.query(
      "INSERT INTO group_settlement_schedule_revisions "+
      "(id,group_id,version,frequency,time_zone,anchor_date,effective_at,created_by) "+
      "VALUES($1,$2,2,'manual','UTC',$3,$4,$5)",
      [secondManualRevision,groupId,day(-5),day(-5)+"T00:00:00Z",owner.id]);
    await pool.query(
      "INSERT INTO group_settlement_schedule_revisions "+
      "(id,group_id,version,frequency,time_zone,anchor_date,effective_at,created_by) "+
      "VALUES($1,$2,3,'weekly','UTC',$3,$4,$5)",
      [weeklyRevision,groupId,day(-3),day(-3)+"T00:00:00Z",owner.id]);
    const historicCreated=await must(owner,"POST",cyclesApi,{
      expectedScheduleVersion:3,requestKey:randomUUID(),
      startDate:day(-5),endDate:day(-4)},201);
    assert.equal(historicCreated.cycle.source,"manual");
    assert.equal(historicCreated.cycle.scheduleRevisionId,secondManualRevision,
      "backfill must match its historic manual revision automatically");
    const blockedWeekly=await must(owner,"POST",cyclesApi,{
      expectedScheduleVersion:3,requestKey:randomUUID(),
      startDate:day(-2),endDate:day(-1)},409);
    assert.match(blockedWeekly.error,/lịch Thủ công|kỳ định kỳ/);
    await owner.page.goto(ORIGIN+"/groups/"+groupId+"/manage?section=schedule");
    const activeSchedule=owner.page.locator('section[aria-labelledby="cycle-schedule-heading"]:visible');
    await activeSchedule.getByText("Tạo kỳ thủ công từ lịch cũ",{exact:true}).waitFor();
    assert.equal(await activeSchedule.count(),1,"only one schedule region may be visible");
    await activeSchedule.getByRole("link",{name:"Tạo kỳ thủ công",exact:true}).click();
    const createButton=owner.page.locator("#manual-cycle-form:visible").getByRole("button",{name:"Tạo kỳ thủ công",exact:true});
    await createButton.waitFor();
    assert.equal(await owner.page.locator("#manual-cycle-form:visible").getByRole("button",{name:"Tạo kỳ mới"}).getAttribute("aria-expanded"),"true","schedule shortcut expands the form");
    assert.equal(await owner.page.getByText("Khoảng lịch Thủ công",{exact:true}).count(),0,
      "multiple historic schedules must not expose a technical revision picker");
    assert.equal(await createButton.isEnabled(),true,
      "the date-only form should infer the latest eligible manual window");

    await must(owner,"POST",cyclesApi+"/"+cycleId+"/review",
      {expectedVersion:1});
    // Before the snapshot is sealed, REVIEW manual dates can still be edited.
    const previewBeforeEdit=await must(owner,"GET",
      cyclesApi+"/"+cycleId+"/snapshot",undefined);
    assert.equal(previewBeforeEdit.snapshot?.state,"review");
    const revisedPeriod=await must(owner,"PATCH",cyclesApi+"/"+cycleId,{
      expectedVersion:2,expectedDraftRevision:0,
      startDate:day(-10),endDate:day(-5),
    });
    assert.equal(revisedPeriod.cycle.state,"review");
    assert.equal(revisedPeriod.cycle.draftRevision,1);
    await must(owner,"POST",cyclesApi+"/"+cycleId+"/snapshot",{
      expectedVersion:2,expectedDraftRevision:0,requestKey:randomUUID(),
      expectedFingerprint:previewBeforeEdit.snapshot.fingerprint,
    },409); // unchanged money fingerprint is NOT enough; draft revision matters

    // All unlocked periods may be cancelled, with a tombstone and audit.
    const historicalId=historicCreated.cycle.id;
    await must(owner,"POST",cyclesApi+"/"+historicalId+"/review",
      {expectedVersion:1});
    await must(other,"DELETE",cyclesApi+"/"+historicalId,{
      expectedVersion:2,expectedDraftRevision:0,
    },403);
    const deletedHistoric=await must(owner,"DELETE",
      cyclesApi+"/"+historicalId,{
        expectedVersion:2,expectedDraftRevision:0,
      });
    assert.equal(deletedHistoric.cancelled,true);
    const weeklyCycleId=randomUUID();
    await pool.query(
      "INSERT INTO group_settlement_cycles "+
      "(id,group_id,schedule_revision_id,source,period_start,period_end,"+
      "time_zone,start_at,end_at) "+
      "VALUES($1,$2,$3,'scheduled',$4::date,$5::date,'UTC',"+
      "$4::date::timestamptz,$5::date::timestamptz)",
      [weeklyCycleId,groupId,weeklyRevision,day(-3),day(4)]);
    await owner.page.goto(ORIGIN+"/groups/"+groupId+"/manage?section=periods");
    await owner.page.getByRole("button",{name:"Sửa kỳ"}).first().waitFor();
    assert.equal(await owner.page.locator("#manual-cycle-form:visible").getByRole("button",{name:"Tạo kỳ mới"}).getAttribute("aria-expanded"),"false");
    assert.equal(await owner.page.getByRole("textbox",{name:"Bắt đầu kỳ",exact:true}).count(),0,"collapsed create form does not occupy or expose inputs");
    await owner.page.getByRole("button",{name:"Hủy kỳ theo lịch"}).waitFor();
    // Preserve the original fixed navbar and document scrolling. Verify
    // actual hit testing after normal scrolling, not just CSS visibility.
    const nav=owner.page.locator(".app-bottom-nav:visible");
    await nav.waitFor();
    const fixedBar=await nav.boundingBox();
    assert.equal(await nav.evaluate(el=>getComputedStyle(el).position),"fixed");
    assert.equal(await owner.page.locator("#app-content").count(),0,"document is the scrollport");
    for(const button of [owner.page.getByRole("button",{name:"Sửa kỳ"}).first(),
      owner.page.getByRole("button",{name:"Hủy kỳ theo lịch"})]){
      await button.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
      const geometry=await button.evaluate(el=>{
        const nav=document.querySelector(".app-bottom-nav");
        const rect=el.getBoundingClientRect();
        const bar=nav.getBoundingClientRect();
        const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
        return {bottom:rect.bottom,navTop:bar.top,clickable:el.contains(hit),position:getComputedStyle(nav).position};
      });
      assert.equal(geometry.position,"fixed");
      assert.ok(geometry.bottom<=geometry.navTop+1&&geometry.clickable,
        "Period controls must remain reachable above fixed navigation: "+JSON.stringify(geometry));
    }
    const afterScroll=await nav.boundingBox();
    assert.ok(Math.abs(fixedBar.y-afterScroll.y)<=1,"navbar must not move while document scrolls");
    await noHorizontalOverflow(owner.page,project+" period controls");
    const deletedWeekly=await must(owner,"DELETE",cyclesApi+"/"+weeklyCycleId,{
      expectedVersion:1,expectedDraftRevision:0,
    });
    assert.equal(deletedWeekly.cancelled,true);
    const persistedTombstone=await pool.query(
      "SELECT cancelled_at IS NOT NULL AS cancelled,source,state "+
      "FROM group_settlement_cycles WHERE id=$1",[weeklyCycleId]);
    assert.deepEqual(persistedTombstone.rows[0],
      {cancelled:true,source:"scheduled",state:"open"});
    // A previously scheduled interval may be manually split ONLY after
    // an explicit manager cancellation. The cancelled weekly slot remains
    // a cron tombstone; all new periods are sourced as MANUAL.
    const replacementCycle=await must(owner,"POST",cyclesApi,{
      expectedScheduleVersion:3,requestKey:randomUUID(),
      startDate:day(-2),endDate:day(-1),
    },201);
    assert.equal(replacementCycle.cycle.source,"manual");
    assert.equal(replacementCycle.cycle.scheduleRevisionId,weeklyRevision);
    // The server must reject date ranges spanning outside the cancelled slot.
    const crossingSlot=await must(owner,"POST",cyclesApi,{
      expectedScheduleVersion:3,requestKey:randomUUID(),
      startDate:day(-2),endDate:day(5),
    },409);
    assert.match(crossingSlot.error,/hủy|khoảng|lịch/i);
    // Retain overlap protection between manual replacements.
    const duplicateReplacement=await must(owner,"POST",cyclesApi,{
      expectedScheduleVersion:3,requestKey:randomUUID(),
      startDate:day(-2),endDate:day(-1),
    },409);
    assert.match(duplicateReplacement.error,/giao nhau|chồng|trùng/i);
    const updatedReplacement=await must(owner,"PATCH",
      cyclesApi+"/"+replacementCycle.cycle.id,{
        expectedVersion:1,expectedDraftRevision:0,
        startDate:day(-2),endDate:day(0),
      });
    assert.equal(updatedReplacement.cycle.draftRevision,1);
    const rejectedEdit=await must(owner,"PATCH",
      cyclesApi+"/"+replacementCycle.cycle.id,{
        expectedVersion:1,expectedDraftRevision:1,
        startDate:day(-2),endDate:day(5),
      },409);
    assert.match(rejectedEdit.error,/hủy|khoảng|lịch/i);
    const persistedPair=await pool.query(
      "SELECT source,cancelled_at IS NOT NULL AS cancelled "+
      "FROM group_settlement_cycles WHERE id=ANY($1::uuid[]) ORDER BY source",
      [[weeklyCycleId,replacementCycle.cycle.id]]);
    assert.equal(persistedPair.rows.length,2);
    assert.equal(persistedPair.rows.filter(x=>x.source==="scheduled"&&x.cancelled).length,1);
    assert.equal(persistedPair.rows.filter(x=>x.source==="manual"&&!x.cancelled).length,1);
    const draft=(title,payerId,debtorId,amount)=>({
      title,occurredOn:day(-8),payerId,
      items:[{name:"Synthetic expense",quantity:1,
        unitPriceMinor:String(amount),participants:[debtorId]}],
    });
    await must(owner,"POST","/api/groups/"+groupId+"/expenses",
      draft("RR002 owner-paid dinner",owner.id,other.id,130000),201);
    await must(other,"POST","/api/groups/"+groupId+"/expenses",
      draft("RR002 counterparty-paid groceries",other.id,owner.id,100000),201);

    // UX-06: real browser verifies person-first debt navigation, separate directions,
    // allocated shares, manager scope, and narrow-screen detail on synthetic data.
    const ux06Group="/groups/"+groupId;
    const ux06Money=n=>new Intl.NumberFormat("vi-VN").format(BigInt(n))+" ₫";
    await other.page.goto(ORIGIN+ux06Group);
    const spending=other.page.getByRole("region",{name:"Chi tiêu của nhóm"});
    await spending.getByText("Phần của bạn",{exact:true}).waitFor();
    assert.ok((await spending.innerText()).includes(ux06Money(130000)));
    assert.ok((await spending.innerText()).includes(ux06Money(230000)));
    // Both the group tabs and the main navbar have a "Công nợ" link.
    // Target the group navigation explicitly, and verify its destination.
    const groupDebtLink=other.page.getByRole("navigation",{name:"Trong nhóm",exact:true}).getByRole("link",{name:"Công nợ",exact:true});
    assert.equal(await groupDebtLink.getAttribute("href"),ux06Group+"/debts");
    await groupDebtLink.click();
    await other.page.waitForURL(url=>url.pathname===ux06Group+"/debts");
    const people=other.page.getByRole("region",{name:"Công nợ theo người"});
    await people.waitFor();
    assert.ok((await people.innerText()).includes(ux06Money(130000)));
    assert.equal(await other.page.getByRole("link",{name:"Cả nhóm",exact:true}).count(),0);
    await people.getByRole("link").filter({hasText:owner.name}).click();
    const ownSources=other.page.getByRole("region",{name:"Khoản chi liên quan"});
    await ownSources.getByText("RR002 owner-paid dinner",{exact:true}).waitFor();
    await noHorizontalOverflow(other.page,project+" UX-04 person detail");
    await other.page.goto(ORIGIN+ux06Group+"/debts?tab=receive");
    await people.waitFor();
    assert.ok((await people.innerText()).includes(ux06Money(100000)));
    await admin.page.goto(ORIGIN+ux06Group+"/debts?tab=all");
    await admin.page.getByRole("link",{name:"Cả nhóm",exact:true}).waitFor();
    const adminPairs=admin.page.getByRole("region",{name:"Công nợ theo người"});
    await adminPairs.waitFor();
    assert.ok((await adminPairs.innerText()).includes(ux06Money(130000)));
    assert.ok((await adminPairs.innerText()).includes(ux06Money(100000)));
    await admin.page.goto(ORIGIN+ux06Group+"/debts?tab=all&debtor="+encodeURIComponent(other.id)+"&creditor="+encodeURIComponent(owner.id));
    await admin.page.getByRole("region",{name:"Khoản chi liên quan"}).waitFor();
    assert.equal(await admin.page.getByRole("link",{name:"Thanh toán",exact:true}).count(),0,"read permission never grants payment for others");
    await other.page.goto(ORIGIN+ux06Group+"/debts?tab=all&debtor="+encodeURIComponent(owner.id)+"&creditor="+encodeURIComponent(other.id));
    assert.equal(await other.page.getByRole("region",{name:"Khoản chi liên quan"}).count(),0,"forged manager scope must not open a directed pair");
    if(project.includes("phone"))await capture(other.page,project,"ux06-person-debts");

    // Actual signed-browser stale fingerprint: the owner reads a REVIEW
    // preview, while another original invoice is added before confirmation.
    await owner.page.goto(ORIGIN+detail);
    await owner.page.getByRole("heading",{name:"Kiểm tra số liệu"}).waitFor();
    await owner.page.getByRole("button",{
      name:"Kiểm tra số liệu"}).click();
    await owner.page.getByText("Chưa chốt",{exact:true}).waitFor();
    await owner.page.getByText(/Cặp công nợ \(/).click();
    await owner.page.getByText(/Hóa đơn trong kỳ \(/).click();
    await owner.page.getByText("RR002 owner-paid dinner",{exact:true}).waitFor();
    await owner.page.getByText("Mã kiểm tra số liệu",{exact:true}).click();
    assert.match(await owner.page.locator("code").filter({hasText:/^[0-9a-f]{64}$/}).first().innerText(),/^[0-9a-f]{64}$/);
    const lock=owner.page.getByRole("button",{
      name:"Chốt số liệu"});
    assert.equal(await lock.isDisabled(),true,"Lock must require explicit consent");
    await must(owner,"POST","/api/groups/"+groupId+"/expenses",
      draft("RR002 stale review new invoice",owner.id,other.id,20000),201);
    await seedSyntheticSources(groupId,owner.id,other.id,day(-9));
    // Install before the checkbox receives focus so the probe sees the
    // entire focus transition leading into the button's pointer gesture.
    await installSnapshotPointerProbe(owner.page);
    await owner.page.getByRole("checkbox",{
      name:/Tôi đã kiểm tra số liệu/
    }).check();
    // The fixed nav must stay stable during checkbox->button focus changes,
    // including desktop and device-emulated pointer interactions.
    assert.notEqual(await owner.page.locator(".app-bottom-nav")
      .evaluate(el=>getComputedStyle(el).display),"none",
      "Bottom navigation must not toggle off on consent checkbox focus");
    // Observe the actual POST response rather than guessing from an
    // unrelated alert. Playwright's click() waits for input dispatch, NOT
    // the async fetch() or React state commit after HTTP 409.
    const snapshotPath=apiFor(groupId,cycleId)+"/snapshot";
    let dispatched=0;
    const recordSnapshotRequest=request=>{
      if(request.method()==="POST"&&
        new URL(request.url()).pathname===snapshotPath)dispatched++;
    };
    owner.page.on("request",recordSnapshotRequest);
    const jsErrors=[];
    const recordPageError=error=>{
      jsErrors.push(String(error?.name??"Error")+": "+
        String(error?.message??"unknown").slice(0,180));
    };
    owner.page.on("pageerror",recordPageError);
    // Count REAL DOM click dispatches, without replacing or invoking React's
    // handler. A browser that sees a native click but sends no HTTP POST
    // has a different problem from Playwright never delivering the click.
    await owner.page.evaluate(()=>{
      globalThis.__rr002LockClickCount=0;
      document.addEventListener("click",event=>{
        const el=event.target;
        if(el instanceof Element&&el.closest("button")?.textContent
          ?.includes("Chốt số liệu"))
          globalThis.__rr002LockClickCount++;
      },true);
    });
    let staleResponse;
    try{
      assert.equal(await lock.isEnabled(),true,
        "consented snapshot lock button must become enabled");
      staleResponse=await observeBrowserPost(
        owner.page,snapshotPath,()=>lock.click({timeout:8000}),10000);
    }catch(error){
      // All values are browser capabilities, control state or synthetic-only
      // frontend errors. Do NOT log request headers, tokens or finance data.
      const diagnostic=await owner.page.evaluate(()=>({
        nativeClicks:globalThis.__rr002LockClickCount??0,
        secureContext:globalThis.isSecureContext,
        randomUUID:typeof globalThis.crypto?.randomUUID,
        buttonTexts:[...document.querySelectorAll("button")].map(el=>
          el.textContent?.trim()).filter(text=>text?.includes("Chốt số liệu")||
            text?.includes("Đang khóa")).slice(0,2),
      })).catch(()=>({nativeClicks:"unknown",secureContext:"unknown",
        randomUUID:"unknown",buttonTexts:[]}));
      const previewVisible=await owner.page.getByText(
        "Chưa chốt").isVisible().catch(()=>false);
      const buttonVisible=await lock.isVisible().catch(()=>false);
      const consent=await owner.page.getByRole("checkbox",{
        name:/Tôi đã kiểm tra số liệu/
      }).isChecked().catch(()=>false);
      const alerts=await owner.page.getByRole("alert").allInnerTexts()
        .catch(()=>[]);
      const pointerProbe=await owner.page.evaluate(()=>
        globalThis.__rr002PointerProbe?.snapshot()??null).catch(()=>null);
      throw new Error("RR-002 snapshot click/POST failed: dispatched="+
        dispatched+", nativeClicks="+diagnostic.nativeClicks+
        ", secureContext="+diagnostic.secureContext+
        ", crypto.randomUUID="+diagnostic.randomUUID+
        ", buttonLabels="+JSON.stringify(diagnostic.buttonTexts)+
        ", buttonVisible="+buttonVisible+", previewVisible="+
        previewVisible+", consent="+consent+
        ", alerts="+JSON.stringify(alerts.map(x=>x.slice(0,180)).slice(0,2))+
        ", pageErrors="+JSON.stringify(jsErrors.slice(0,3))+
        ", pointerProbe="+JSON.stringify(pointerProbe)+
        "; underlying="+String(error?.message??error).slice(0,1400));
    }finally{
      owner.page.off("request",recordSnapshotRequest);
      owner.page.off("pageerror",recordPageError);
      await owner.page.evaluate(()=>
        globalThis.__rr002PointerProbe?.stop()).catch(()=>{});
    }
    // Regression for the exact observed bug: the browser's pointerdown
    // reached the lock button, but focusout re-displayed fixed z-40 nav and
    // pointerup hit that nav. Response alone must not hide a click regression.
    const clickEvidence=await owner.page.evaluate(()=>
      globalThis.__rr002PointerProbe?.snapshot()??null);
    const lockPointerEvents=clickEvidence?.events.filter(event=>
      ["pointerdown","pointerup","click"].includes(event.type)&&
      event.target==="lock-button")??[];
    for(const type of ["pointerdown","pointerup","click"]){
      assert.ok(lockPointerEvents.some(event=>event.type===type),
        "RR-002 lock gesture must deliver "+type+
        " to the real button; "+JSON.stringify(clickEvidence));
    }
    assert.ok(!clickEvidence.events.some(event=>
      ["pointerup","click"].includes(event.type)&&
      event.target==="bottom-nav"),
      "Fixed navigation must never steal lock gesture");
    assert.equal(staleResponse.status(),409,
      "stale original obligations MUST cause a snapshot-lock HTTP 409");
    // A rejected fingerprint must make the entire preview/consent UI
    // disappear and show the specific server error before permitting retry.
    await owner.page.getByText(
      "Chưa chốt").waitFor({state:"hidden",timeout:10000});
    await owner.page.getByRole("alert").filter({
      hasText:/Số liệu hóa đơn hoặc thanh toán đã thay đổi/
    }).waitFor();
    assert.equal(await owner.page.getByRole("checkbox",{
      name:/Tôi đã kiểm tra số liệu/
    }).count(),0,"a stale preview must also revoke the consent checkbox");
    let state=(await must(owner,"GET",cyclesApi+"/"+cycleId+"/snapshot")).snapshot;
    assert.equal(state.state,"review","stale fingerprint must never lock");
    await owner.page.getByRole("button",{
      name:"Kiểm tra số liệu"}).click();
    await owner.page.getByText("Chưa chốt").waitFor();
    const freshConsent=owner.page.getByRole("checkbox",{
      name:/Tôi đã kiểm tra số liệu/
    });
    const freshLock=owner.page.getByRole("button",{
      name:"Chốt số liệu"});
    // The same money authorization must work without a mouse: focus the
    // checkbox, press Space, Tab to the button and press Enter. Mobile
    // emulations retain their ordinary user pointer/touch click flow;
    // hardware keyboard acceptance is separately tested on real devices.
    if(!project.includes("phone")){
      await freshConsent.focus();
      assert.equal(await freshConsent.isChecked(),false,
        "fresh preview must revoke prior authorization");
      await owner.page.keyboard.press("Space");
      assert.equal(await freshConsent.isChecked(),true,
        "Space must explicitly check snapshot consent");
      await owner.page.keyboard.press("Tab");
      let lockHasFocus=await freshLock.evaluate(
        el=>el===document.activeElement);
      // On macOS Playwright WebKit intentionally follows Safari's system
      // Keyboard Navigation preference. With the default policy plain Tab
      // can skip native <button>s; Option+Tab includes all form controls.
      // Use that REAL keyboard path only when standard Tab did not land
      // on the button; do not add tabindex, force focus or click the button.
      if(!lockHasFocus&&project==="webkit-desktop"&&process.platform==="darwin"){
        await freshConsent.focus();
        await owner.page.keyboard.press("Alt+Tab");
        lockHasFocus=await freshLock.evaluate(
          el=>el===document.activeElement);
      }
      if(!lockHasFocus){
        const focused=await owner.page.evaluate(()=>{
          const el=document.activeElement;
          return {tag:el?.tagName?.toLowerCase()??"none",
            type:el?.getAttribute?.("type")??null,
            role:el?.getAttribute?.("role")??null};
        });
        assert.fail("Keyboard focus must reach the snapshot lock button "+
          "via Tab or native macOS WebKit Option+Tab; project="+project+
          ", host="+process.platform+", actual="+JSON.stringify(focused));
      }
      const lockedResponse=await observeBrowserPost(owner.page,snapshotPath,
        ()=>owner.page.keyboard.press("Enter"));
      assert.equal(lockedResponse.status(),200,
        "keyboard Enter must commit a fresh authorized snapshot lock");
    }else{
      await freshConsent.check();
      const lockedResponse=await observeBrowserPost(owner.page,snapshotPath,
        ()=>freshLock.click());
      assert.equal(lockedResponse.status(),200,
        "mobile pointer confirmation must commit the real snapshot lock");
    }
    await owner.page.getByText("Đã chốt số liệu",{exact:true}).first().waitFor();
    state=(await must(owner,"GET",cyclesApi+"/"+cycleId+"/snapshot")).snapshot;
    assert.equal(state.state,"locked");
    assert.equal(state.obligationCount,55,"50-row UI must not truncate underlying ledger");
    const startingMoney=await originalBalance(groupId);
    assert.equal(startingMoney.obligations,55);
    assert.equal(startingMoney.noncash_docs,0);
    assert.equal(startingMoney.cash_requests,0);

    // Server-rendered original source links; live totals are identical on
    // page 1 and page 2, never recomputed from 50 visible rows.
    await owner.page.goto(ORIGIN+detail);
    await owner.page.getByRole("link",{name:/Khoản trong kỳ/}).first().click();
    await owner.page.waitForURL(url=>url.searchParams.get("view")==="sources");
    await owner.page.getByRole("heading",{name:"Khoản trong kỳ",exact:true}).first().waitFor();
    const src=owner.page.getByRole("region",{name:"Khoản trong kỳ"});
    await src.getByText("Chi tiết số tiền",{exact:true}).click();
    const totals=await src.locator("dl").first().innerText();
    assert.match(await src.innerText(),/55 khoản nợ/);
    await src.getByRole("link",{name:"Tiếp"}).click();
    await owner.page.waitForURL(/page=2/);
    const page2=owner.page.getByRole("region",{name:"Khoản trong kỳ"});
    await page2.getByText("Trang 2/2",{exact:true}).waitFor();
    if(await page2.locator("details").first().getAttribute("open")===null)
      await page2.getByText("Chi tiết số tiền",{exact:true}).click();
    await page2.locator("dl").first().waitFor({state:"visible"});
    assert.equal(await page2.locator("dl").first().innerText(),totals,
      "Snapshot/live summary must not be reduced by page 2 pagination");
    assert.ok((await page2.getByRole("list",{name:"Nguồn công nợ gốc"}).locator("li").count())>0);
    const firstSource=page2.getByRole("list",{name:"Nguồn công nợ gốc"}).getByRole("link").first();
    await assertTapTarget(firstSource,"original invoice link");
    await page2.getByRole("link",{name:"Trước"}).click();
    await owner.page.waitForURL(url=>url.searchParams.get("page")==="1");

    // Signed sent/received controls remain truly disabled until the
    // group owner enables Financial Engine, without showing approval UI.
    await owner.page.goto(ORIGIN+detail);
    await owner.page.getByRole("link",{name:"Thanh toán",exact:true}).click();
    await owner.page.waitForURL(url=>url.searchParams.get("view")==="settle");
    await owner.page.getByRole("link",{name:"Trả tiền",exact:true}).click();
    await owner.page.waitForURL(url=>url.searchParams.get("mode")==="cash");
    await owner.page.getByRole("link",{name:"Bù nợ",exact:true}).click();
    await owner.page.waitForURL(url=>url.searchParams.get("view")==="settle"&&!url.searchParams.has("mode"));
    const selector=owner.page.getByLabel("Chọn người");
    await selector.selectOption({label:other.name});
    await assertTapTarget(selector,"counterparty selector");
    const sent=owner.page.getByRole("button",{name:"Đã nhận tiền",exact:true});
    await sent.waitFor();
    assert.equal(await sent.isDisabled(),true);
    await assertTapTarget(sent,"disabled cash attestation");
    const originals=owner.page.getByRole("link",{name:"Xem hóa đơn trong kỳ"});
    await originals.focus();
    await owner.page.keyboard.press("Enter");
    await owner.page.waitForURL(url=>url.searchParams.get("view")==="sources");
    await noHorizontalOverflow(owner.page,project+" locked detail");
    if(project.includes("phone"))await capture(owner.page,project,"locked-cycle");

    // Critical privacy boundary: another group admin is not one of the pair.
    const pairUrl=apiFor(groupId,cycleId)+"/bilateral-proposals"+
      "?partyAId="+encodeURIComponent(owner.id)+
      "&partyBId="+encodeURIComponent(other.id);
    const forbidden=await send(admin,"GET",pairUrl);
    assert.equal(forbidden.response.status(),403,
      "Admin cannot inspect another pair's private bilateral proposal");
    const forbiddenOutsider=await send(outsider,"GET",pairUrl);
    assert.ok([403,404].includes(forbiddenOutsider.response.status()));
    await outsider.page.goto(ORIGIN+detail+"?view=sources");
    assert.equal(await outsider.page.getByRole("heading",{
      name:"Khoản trong kỳ"}).count(),0,
      "Nonmember cannot render financial details by direct deep link");

    // An original pair member opens a dispute with explicit consent;
    // another member must not see its private reason or audit entries.
    const reason="RR002 synthetic invoice split needs two-party reconciliation";
    await owner.page.goto(ORIGIN+detail+"?view=check&panel=disputes");
    await owner.page.getByLabel("Chọn khoản nợ")
      .selectOption({index:1});
    await owner.page.getByLabel("Nội dung").fill(reason);
    const createDisputeButton=owner.page.getByRole("button",{name:"Gửi tranh chấp"});
    assert.equal(await createDisputeButton.isDisabled(),true,
      "Dispute submission must require a separate acknowledgement");
    await owner.page.getByRole("checkbox",{name:/Tôi hiểu tranh chấp không tự hủy nợ/})
      .check();
    const disputesPath=apiFor(groupId,cycleId)+"/disputes";
    const opened=await observeBrowserPost(owner.page,disputesPath,
      ()=>createDisputeButton.click());
    const opening=await opened.json().catch(()=>null);
    assert.equal(opened.status(),201,"opening dispute must commit via signed POST: "+
      JSON.stringify(opening)?.slice(0,180));
    const disputeId=opening?.dispute?.id;
    assert.match(disputeId??"",/^[0-9a-f-]{36}$/i,
      "open dispute response must provide a durable id");
    assert.equal(opening.dispute.reason,reason);
    await owner.page.locator("article").filter({hasText:reason}).first().waitFor();
    const disputeResponse=await must(owner,"GET",disputesPath);
    assert.ok(disputeResponse.disputes.some(x=>x.id===disputeId&&x.reason===reason),
      "committed dispute must be visible to its real reporter");
    const adminDisputes=await must(admin,"GET",apiFor(groupId,cycleId)+"/disputes");
    assert.ok(!adminDisputes.disputes.some(x=>x.id===disputeId),
      "unrelated admin cannot enumerate pair dispute");
    await other.page.goto(ORIGIN+detail+"?view=check&panel=disputes");
    await other.page.getByText(reason).first().waitFor();
    await other.page.getByRole("button",{
      name:"Trả lời"}).click();
    const responseGroup=other.page.getByRole("group",{name:"Phản hồi tranh chấp"});
    await responseGroup.getByLabel("Trả lời")
      .fill("RR002 synthetic counterparty accepts this review");
    const eventsPath=disputesPath+"/"+disputeId+"/events";
    const answered=await observeBrowserPost(other.page,eventsPath,
      ()=>responseGroup.getByRole("button",{
        name:"Gửi"}).click());
    assert.equal(answered.status(),201,
      "counterparty response must persist before reading the event timeline");
    await other.page.getByText("RR002 synthetic counterparty accepts this review")
      .first().waitFor();
    await owner.page.reload();
    await owner.page.getByText(reason).first().waitFor();
    await owner.page.getByRole("button",{
      name:"Đã giải quyết"}).click();
    const resolveGroup=owner.page.getByRole("group",{name:"Phản hồi tranh chấp"});
    await resolveGroup.getByLabel("Trả lời")
      .fill("RR002 mutually reviewed original source");
    const resolved=await observeBrowserPost(owner.page,eventsPath,
      ()=>resolveGroup.getByRole("button",{
        name:"Gửi"}).click());
    assert.equal(resolved.status(),201,
      "reporter resolution must persist before the browser reads the timeline");
    await owner.page.getByText("RR002 mutually reviewed original source")
      .first().waitFor();
    await admin.page.goto(ORIGIN+detail+"?view=check&panel=disputes");
    assert.equal(await admin.page.getByText(reason).count(),0,
      "pair-private dispute text must not leak through unrelated member UI");

    // Controlled network failure is a separate signed browser interaction.
    // This context deliberately disables ONLY Service Worker interception:
    // Playwright documents that page.route cannot reliably see requests
    // handled by an active worker. The main signed browser above still
    // uses real Service Workers for all finance/manifest interactions.
    const offlineContext=await browser.newContext({...options,
      baseURL:ORIGIN,serviceWorkers:"block",
      storageState:await owner.context.storageState()});
    try{
      const offlinePage=await offlineContext.newPage();
      // A real server commit whose response is lost to the browser. Editing
      // the form must not create a second invoice with a different key.
      const expensePath="/api/groups/"+uiGroupId+"/expenses";
      const expenseMatcher=url=>new URL(url).pathname===expensePath;
      let lostCommit=0;
      await offlinePage.route(expenseMatcher,async route=>{
        if(route.request().method()!=="POST"){await route.continue();return;}
        const committed=await route.fetch();
        assert.equal(committed.status(),201);
        lostCommit++;
        await route.abort("failed");
      });
      await offlinePage.goto(ORIGIN+"/groups/"+uiGroupId+"/expenses/new");
      // Next may retain hidden route trees; assert exactly one interactive
      // form and scope every action to that form, never a hidden SSR copy.
      const recoveryForm=offlinePage.locator('form[data-ready="true"]:visible');
      await recoveryForm.waitFor();
      assert.equal(await recoveryForm.count(),1,"only one hydrated create form may be visible");
      await recoveryForm.getByLabel("Tên khoản chi",{exact:true}).fill("RR002 lost response");
      await recoveryForm.getByRole("button",{name:"Tiếp",exact:true}).click();
      await recoveryForm.getByLabel("Tên món 1",{exact:true}).fill("Original payload");
      await recoveryForm.getByLabel("Đơn giá (VND)",{exact:true}).fill("12345");
      await recoveryForm.getByRole("button",{name:"Tạo khoản chi",exact:true}).click();
      await recoveryForm.getByRole("button",{name:"Kiểm tra và lưu lại yêu cầu trước",exact:true}).waitFor();
      assert.equal(lostCommit,1);
      await offlinePage.unroute(expenseMatcher);
      await recoveryForm.getByLabel("Đơn giá (VND)",{exact:true}).fill("23456");
      await recoveryForm.getByRole("button",{name:"Tạo khoản chi",exact:true}).click();
      await recoveryForm.getByText("Lần lưu trước chưa rõ kết quả. Hãy xử lý yêu cầu cũ trước khi tạo khoản chi khác.",{exact:true}).waitFor();
      await recoveryForm.getByRole("button",{name:"Kiểm tra và lưu lại yêu cầu trước",exact:true}).click();
      await offlinePage.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
      assert.ok(!offlinePage.url().endsWith("/new"));
      const lostRows=await pool.query("SELECT total_minor::text FROM expenses WHERE group_id=$1 AND title='RR002 lost response'",[uiGroupId]);
      assert.deepEqual(lostRows.rows,[{total_minor:"12345"}]);

      // Real account-scoped notification reads and an intercepted stale GET.
      // A cycle_locked card intentionally replaces the producer title with
      // "Kỳ đã chốt số liệu". Use a real reminder event for the unique
      // account-scope marker, since reminders preserve their title and body.
      const noticeTitle="RR002 scoped "+randomUUID();
      await pool.query("SELECT sc009_emit_notice($1,$2,$3,$4,$5,'cycle_reminder',$6,'Synthetic notification',$7)",
        [groupId,cycleId,owner.id,other.id,"rr002:"+randomUUID(),noticeTitle,detail]);
      const scopedFeed=await must(owner,"GET","/api/notifications?limit=20");
      const scopedNotice=scopedFeed.notifications.find(n=>n.title===noticeTitle);
      assert.ok(scopedNotice,"owner must receive the unique synthetic reminder");
      assert.equal(scopedNotice.kind,"cycle_reminder");
      assert.equal(scopedNotice.href,detail);
      const initialNoticeMatcher=url=>new URL(url).pathname==="/api/notifications";
      let releaseInitial;
      const initialGate=new Promise(resolve=>{releaseInitial=resolve;});
      const initialHandler=async route=>{
        await initialGate;
        try{await route.continue();}catch(error){
          // Superseded notification reads are intentionally aborted by the
          // provider. Playwright may already have disposed that route.
          if(!/Route is already handled!/.test(String(error)))throw error;
        }
      };
      await offlinePage.route(initialNoticeMatcher,initialHandler);
      try{
        await offlinePage.goto(ORIGIN+"/activity");
        await offlinePage.getByText("Chưa tải số thông báo",{exact:true}).waitFor();
        assert.equal(await offlinePage.getByText("0 chưa đọc",{exact:true}).count(),0);
        assert.equal(await offlinePage.getByLabel(/thông báo chưa đọc/).count(),0);
      }finally{releaseInitial();await offlinePage.unrouteAll({behavior:"wait"});}
      await offlinePage.getByText(noticeTitle,{exact:true}).waitFor();
      const beforeCount=(await must(owner,"GET","/api/notifications?limit=20")).unreadCount;
      assert.ok(beforeCount>0);
      await offlinePage.getByText(beforeCount+" chưa đọc",{exact:true}).waitFor();
      await offlinePage.getByLabel(beforeCount+" thông báo chưa đọc",{exact:true}).waitFor();
      let releaseStale;
      const staleGate=new Promise(resolve=>{releaseStale=resolve;});
      let staleStarted;
      const staleSeen=new Promise(resolve=>{staleStarted=resolve;});
      const noticeMatcher=url=>new URL(url).pathname==="/api/notifications";
      let interceptedStale=false;
      await offlinePage.route(noticeMatcher,async route=>{
        if(interceptedStale){await staleGate;await route.continue();return;}
        interceptedStale=true;
        const prior=await route.fetch();
        staleStarted();
        await staleGate;
        try{await route.fulfill({response:prior});}catch{/* browser cancelled stale request */}
      });
      try{
        await offlinePage.evaluate(()=>window.dispatchEvent(new Event("focus")));
        await Promise.race([staleSeen,sleep(10000).then(()=>{throw Error("stale feed not intercepted");})]);
        await offlinePage.getByRole("button",{name:"Thao tác thông báo",exact:true}).click();
        await offlinePage.getByRole("button",{name:"Đọc tất cả",exact:true}).click();
        // All feed GETs are held; the mutation response itself must update
        // both counters before any subsequent list refresh can complete.
        await offlinePage.getByText("0 chưa đọc",{exact:true}).waitFor();
        assert.equal(await offlinePage.getByLabel(/thông báo chưa đọc/).count(),0);
        assert.ok(offlinePage.url().endsWith("/activity"));
        releaseStale();
        assert.equal((await must(owner,"GET","/api/notifications?limit=20")).unreadCount,0);
        assert.equal(await offlinePage.getByLabel(/thông báo chưa đọc/).count(),0);
      }finally{releaseStale();await offlinePage.unroute(noticeMatcher);}
      // Switch to another real authenticated session in the same browser.
      await offlineContext.clearCookies();
      await offlineContext.addCookies(await other.context.cookies(ORIGIN));
      await offlinePage.goto(ORIGIN+"/activity");
      const otherFeed=await must(other,"GET","/api/notifications?limit=20");
      assert.ok(!otherFeed.notifications.some(n=>n.id===scopedNotice.id||n.title===noticeTitle),
        "a different account must not receive the owner's unique notification");
      await offlinePage.getByText(otherFeed.unreadCount+" chưa đọc",{exact:true}).waitFor();
      assert.equal(await offlinePage.getByText(noticeTitle,{exact:true}).count(),0);
      await offlineContext.clearCookies();
      await offlineContext.addCookies(await owner.context.cookies(ORIGIN));
      const reconciliationPath=apiFor(groupId,cycleId)+"/reconciliation";
      const matchesReconciliation=url=>
        new URL(url).pathname===reconciliationPath;
      let intercepted=0;
      let requested=0;
      offlinePage.on("request",request=>{
        if(matchesReconciliation(request.url()))requested++;
      });
      await offlinePage.route(matchesReconciliation,async route=>{
        intercepted++;
        await route.abort("failed");
      });
      await offlinePage.goto(ORIGIN+detail+"?view=check");
      const panel=offlinePage.getByRole("region",{
        name:"Kiểm tra & trao đổi"});
      try{
        await panel.getByRole("alert").first().waitFor({timeout:15000});
      }catch(cause){
        const regionPresent=await panel.count();
        const retryCount=await panel.getByRole("button",{name:"Tải lại"})
          .count().catch(()=>0);
        throw new Error("RR-002 controlled offline WebKit failure: "+
          "intercepted="+intercepted+", requested="+requested+
          ", regionPresent="+regionPresent+", retryCount="+retryCount+
          ", signedIn="+!offlinePage.url().includes("/sign-in")+
          ", original="+String(cause?.message??cause).slice(0,600));
      }
      assert.ok(intercepted>0&&requested>0,
        "Error must be caused by real intercepted browser GET, not a "+
        "preexisting alert or unrelated exception");
      assert.ok(!offlinePage.url().includes("/sign-in"),
        "temporary fetch failure must not force a fresh login");
      await offlinePage.unroute(matchesReconciliation);
      await panel.getByRole("button",{name:"Tải lại"}).click();
      await offlinePage.getByRole("heading",{
        name:"Tổng kết"}).waitFor();
      await noHorizontalOverflow(offlinePage,project+" retry");
    }finally{
      await offlineContext.close();
    }
    await owner.page.reload();
    await owner.page.getByRole("heading",{
      name:"Kiểm tra & trao đổi",level:1}).waitFor();
    assert.ok(!owner.page.url().includes("/sign-in"),
      "browser reload must retain persistent session");
    const afterMoney=await originalBalance(groupId);
    assert.deepEqual(afterMoney,startingMoney,
      "RR-002 UI clicks/dispute messages must not create or discharge ledger funds");
    const noFinance=await pool.query(
      "SELECT count(*)::int AS n FROM group_settlement_bilateral_applications WHERE group_id=$1",
      [groupId]);
    assert.equal(noFinance.rows[0].n,0);

    // Real SC-028 gate: group OWNER enables Financial Engine via the signed
    // owner-only API. Legacy global rollout/cohort no longer grant writes.
    const activationUrl='/api/groups/'+groupId+'/settlement-cycle/owner-activation';
    const toggleOwnerEngine=async(current,enabled)=>{
      const payload={enabled,expectedEnabled:current.enabled,
        expectedSettingsVersion:current.settingsVersion};
      try{
        return await must(owner,'PATCH',activationUrl,payload);
      }catch(e){
        // Only reconcile transport reset, never swallow a real HTTP 403/409.
        // PATCH may already have COMMITTED before the response was lost.
        if(!/ECONNRESET|ECONNREFUSED|socket hang up/.test(String(e)))throw e;
        await sleep(400);
        const observed=await must(owner,'GET',activationUrl);
        if(observed.enabled===enabled)return observed;
        if(observed.enabled!==current.enabled||
          observed.settingsVersion!==current.settingsVersion)throw e;
        return await must(owner,'PATCH',activationUrl,payload);
      }
    };
    const beforeActivation=await must(owner,'GET',activationUrl);
    assert.equal(beforeActivation.enabled,false);
    assert.equal(beforeActivation.emergencyPaused,false);
    const forbiddenActivation=await send(other,'PATCH',activationUrl,{
      enabled:true,expectedEnabled:false,
      expectedSettingsVersion:beforeActivation.settingsVersion,
    });
    assert.equal(forbiddenActivation.response.status(),403,
      'a regular group member cannot enable Financial Engine');
    const activated=await toggleOwnerEngine(beforeActivation,true);
    assert.equal(activated.enabled,true);
    try{
      const pairRegion=user=>user.page.getByRole("region",{name:"Bù nợ của tôi",exact:true});
      // The parent selector stays disabled through mutation, React transition
      // and the refreshed pair reads (loadedKey !== readKey). A POST response
      // alone is NOT a client-side navigation/refresh completion signal.
      const readySelector=user=>pairRegion(user).locator('select[id="cycle-pair-member"]:enabled');
      const waitPairReady=async user=>{
        await readySelector(user).waitFor();
        assert.equal(await readySelector(user).count(),1,"exactly one ready personal pair selector");
      };
      const openPair=async(user,counterparty)=>{
        await user.page.goto(ORIGIN+detail+"?view=settle");
        assert.equal((await must(user,'GET','/api/groups/'+groupId+'/settlement-cycle/settings')).effectiveEnabled,true);
        await waitPairReady(user);
        await readySelector(user).selectOption({value:counterparty.id});
      };
      const pairCashPath=apiFor(groupId,cycleId)+'/pair-cash';
      const cashTap=async(user,label)=>{
        const button=pairRegion(user).getByRole('button',{name:label,exact:true});
        await button.waitFor();
        const response=await observeBrowserPost(user.page,pairCashPath,()=>button.click());
        assert.equal(response.status(),200,'signed money attestation must POST exactly once');
        return response.json();
      };
      await openPair(owner,other);
      const first=await cashTap(owner,'Đã nhận tiền');
      assert.equal(first.state,'pending','one side cannot discharge either debt');
      assert.ok(BigInt(first.amountMinor)>0n,'the cycle has an actual cash difference');
      const expectedPendingMoney=new Intl.NumberFormat("vi-VN").format(BigInt(first.amountMinor))+" ₫";
      // First prove the initiating browser applied the committed response,
      // including the fresh pending amount. Then wait for all pair reads
      // and the router.refresh transition to settle before leaving the page.
      await pairRegion(owner).getByText("Đã gửi yêu cầu mới. Chờ bên đối ứng xác nhận.",{exact:true}).waitFor();
      await pairRegion(owner).getByText("Chờ xác nhận · "+expectedPendingMoney,{exact:true}).waitFor();
      await waitPairReady(owner);
      const beforeSecond=await originalBalance(groupId);
      assert.deepEqual(beforeSecond,startingMoney,"first attestation must leave original ledger and payment entries unchanged");
      assert.equal(beforeSecond.noncash_docs,0);
      assert.equal(beforeSecond.cash_requests,0);
      const pending=await pool.query(
        'SELECT count(*)::int AS n FROM group_settlement_bilateral_cash_intents WHERE group_id=$1 AND status=\'pending\'',
        [groupId]);
      assert.equal(pending.rows[0].n,1);
      // UX-03 separates the personal pair card from manager-only progress.
      // Verify the same pending intent in both surfaces, without granting
      // the ordinary member access to the manager's diagnostic list.
      // Read the manager projection in another signed tab. In particular,
      // WebKit can interrupt page.goto on the mutation tab if a streamed
      // refresh commits the old URL at the same time. Do not retry or ignore
      // interrupted navigation; leave the mutation page intact.
      const progressPage=await owner.context.newPage();
      try{
        await progressPage.goto(ORIGIN+detail+"?view=progress");
        const pendingProgress=progressPage.getByRole("region",{name:"Tiến độ quyết toán",exact:true});
        const pendingDetails=pendingProgress.locator("summary:visible").filter({hasText:/^Thanh toán chờ xác nhận \(1\)$/});
        await pendingDetails.click();
        await pendingProgress.getByText("Yêu cầu bù nợ đang chờ chưa làm giảm công nợ gốc.",{exact:true}).waitFor();
        assert.equal(await pendingProgress.getByText("Yêu cầu thanh toán đang chờ xác nhận chưa làm giảm công nợ gốc.",{exact:true}).count(),0);
        await noHorizontalOverflow(progressPage,project+" pending manager progress");
      }finally{await progressPage.close();}
      await openPair(other,owner);
      const personalPair=other.page.getByRole("region",{name:"Bù nợ của tôi",exact:true});
      await personalPair.getByText("Công nợ chưa giảm vì khoản đang chờ.",{exact:true}).waitFor();
      await personalPair.getByText(owner.name+" đã báo thanh toán · Bạn kiểm tra và xác nhận",{exact:true}).waitFor();
      await personalPair.getByText("Chờ xác nhận · "+expectedPendingMoney,{exact:true}).waitFor();
      assert.equal(await other.page.getByRole("region",{name:"Tiến độ quyết toán",exact:true}).count(),0);
      assert.deepEqual(await originalBalance(groupId),beforeSecond,"viewing pending intent cannot mutate financial entries");
      const second=await cashTap(other,'Đã chuyển tiền');
      assert.equal(second.state,'confirmed',
        'second actor attestation applies exact bilateral setoff and real cash atomically');
      assert.equal(second.amountMinor,first.amountMinor,
        'confirmed cash must equal the precise transfer the first actor saw');
      // Wait for the actual confirmer's route to render the completed state;
      // do not use a different actor's fresh page as proof of client refresh.
      await other.page.getByText("Đã quyết toán xong!",{exact:true}).waitFor();
      assert.equal(await other.page.getByRole("button",{name:"Đã chuyển tiền",exact:true}).count(),0);
      const intentResult=await pool.query(
        'SELECT status,application_id,settlement_id FROM group_settlement_bilateral_cash_intents WHERE group_id=$1',
        [groupId]);
      assert.equal(intentResult.rows[0].status,'confirmed');
      assert.equal(intentResult.rows[0].application_id,second.applicationId);
      assert.equal(intentResult.rows[0].settlement_id,second.settlementId);
      const settled=await pool.query(
        'SELECT status,initiated_by,resolved_by,amount_minor::text FROM settlements WHERE id=$1',
        [second.settlementId]);
      assert.equal(settled.rows[0].status,'confirmed');
      assert.equal(settled.rows[0].initiated_by,owner.id);
      assert.equal(settled.rows[0].resolved_by,other.id);
      assert.equal(settled.rows[0].amount_minor,first.amountMinor);
      await owner.page.goto(ORIGIN+detail+"?view=settle");
      // The new final cycle state suppresses another payment CTA and shows
      // a single clear read-only link to the report, not a third approval.
      await owner.page.getByText('Đã quyết toán xong!',{exact:true}).waitFor();
      assert.equal(await owner.page.getByRole('button',{name:'Đã chuyển tiền',exact:true}).count(),0);
      const proof=await must(owner,'GET',apiFor(groupId,cycleId)+'/reconciliation');
      assert.ok(proof.settlementCompletedAt,'cycle completes on the second signature');
      assert.equal(proof.state,'locked','snapshot state must never change');
      assert.equal(proof.outstandingMinor,'0');
      assert.equal(proof.pendingCashMinor,'0');
      await owner.page.getByRole('link',{name:'Xem tổng kết kỳ'}).click();
      // The check icon is now Lucide SVG, not a literal check character.
      await owner.page.getByText('Kỳ đã hoàn tất quyết toán.',{exact:true}).waitFor();
      const remaining=await pool.query('SELECT outstanding_minor::text,pending_cash_minor::text FROM bn005_obligation_balances WHERE group_id=$1',[groupId]);
      assert.ok(remaining.rows.every(r=>r.outstanding_minor==='0'&&r.pending_cash_minor==='0'));
      const finished=await originalBalance(groupId);
      assert.equal(finished.obligations,startingMoney.obligations);
      assert.equal(finished.original,startingMoney.original);
      assert.equal(finished.noncash_docs,1);
      assert.equal(finished.cash_requests,1);
      await owner.page.goto(ORIGIN+detail);
      assert.equal(await owner.page.getByRole("region",{name:"Tiến độ quyết toán",exact:true}).count(),0);
      await owner.page.getByRole("link",{name:/Tiến độ quyết toán/}).click();
      await owner.page.waitForURL(url=>url.searchParams.get("view")==="progress");
      const completedProgress=owner.page.getByRole("region",{name:"Tiến độ quyết toán",exact:true});
      await completedProgress.waitFor();
      const totals=await pool.query(`SELECT (SELECT count(*)::int FROM group_settlement_cycle_snapshot_expenses WHERE cycle_id=$1) AS invoices,
        (SELECT count(*)::int FROM group_settlement_cycle_snapshot_obligations WHERE cycle_id=$1) AS debts`,[cycleId]);
      const {invoices,debts}=totals.rows[0];
      const memberProgress=completedProgress.getByRole("region",{name:"Tiến độ thành viên",exact:true});
      await memberProgress.waitFor();
      const progressBar=memberProgress.getByRole("progressbar");
      await progressBar.waitFor();
      assert.equal(await progressBar.getAttribute("value"),await progressBar.getAttribute("max"),"completed cycle must show all participating people finished");
      await completedProgress.getByText("Chi tiết đối soát",{exact:true}).click();
      await completedProgress.getByText(debts+"/"+debts,{exact:true}).waitFor();
      await completedProgress.getByText("Khoản chi hoàn tất: "+invoices+"/"+invoices,{exact:true}).waitFor();
      await owner.page.goto(ORIGIN+detail+"?view=snapshot");
      await owner.page.getByRole("button",{name:"Xem số liệu",exact:true}).click();
      await owner.page.getByText("Còn phải trả (lúc chốt):",{exact:false}).waitFor();
      await owner.page.getByRole("link",{name:"Xem công nợ hiện tại",exact:true}).click();
      await owner.page.waitForURL(url=>url.searchParams.get("view")==="check");
      await noHorizontalOverflow(owner.page,project+' activated finance');
    }finally{
      // Disable only this throwaway group's engine through the same owner
      // API, preserving audit and leaving global emergency controls intact.
      const current=await must(owner,'GET',activationUrl);
      if(current.enabled){
        const disabled=await toggleOwnerEngine(current,false);
        assert.equal(disabled.enabled,false);
      }
    }
    // Production regression: invoices predate the first MANUAL revision.
    // Two already-effective MANUAL revisions share a timezone; they must not
    // force a period boundary. A following WEEKLY revision remains reserved.
    const historicalGroup=(await must(owner,"POST","/api/groups",{
      name:"Historic invoices before schedule fixture",
    },201)).id;
    await pool.query(
      "INSERT INTO group_members(group_id,user_id,role) VALUES($1,$2,'member')",
      [historicalGroup,other.id]);
    await seedHistoricalCycleSettings(pool,historicalGroup,owner.id,day(-29)+"T00:00:00Z");
    await must(owner,"PATCH","/api/groups/"+historicalGroup+
      "/settlement-cycle/settings",{
        expectedVersion:1,requestedEnabled:true,
        requestedBilateralNetting:true});
    await must(owner,"POST","/api/groups/"+historicalGroup+"/expenses",{
      title:"Historic invoice before first manual schedule",
      occurredOn:day(-24),payerId:owner.id,
      items:[{name:"Historic item",quantity:1,
        unitPriceMinor:"15000",participants:[other.id]}],
    },201);
    const eraOne=randomUUID(),eraTwo=randomUUID(),eraWeekly=randomUUID();
    await pool.query(
      "INSERT INTO group_settlement_schedule_heads(group_id,version,updated_by) VALUES($1,3,$2)",
      [historicalGroup,owner.id]);
    for(const [id,version,frequency,anchor] of [
      [eraOne,1,"manual",day(-15)],[eraTwo,2,"manual",day(-10)],
      [eraWeekly,3,"weekly",day(-5)],
    ]){
      await pool.query(
        "INSERT INTO group_settlement_schedule_revisions "+
        "(id,group_id,version,frequency,time_zone,anchor_date,effective_at,created_by) "+
        "VALUES($1,$2,$3,$4,'UTC',$5,$6,$7)",
        [id,historicalGroup,version,frequency,anchor,anchor+"T00:00:00Z",owner.id]);
    }
    const historicalApi=apiFor(historicalGroup);
    const historicSchedule=await must(owner,"GET",
      "/api/groups/"+historicalGroup+"/settlement-cycle/schedule");
    assert.ok(historicSchedule.manualWindows.some(window=>
      window.startDate===day(-24)&&window.endDateExclusive===day(-5)),
      "dates must include earliest invoice and coalesce contiguous manual revisions");
    await owner.page.goto(ORIGIN+"/groups/"+historicalGroup+"/manage?section=periods");
    const collapsedForm=owner.page.locator('#manual-cycle-form:visible');
    await collapsedForm.waitFor();
    assert.equal(await collapsedForm.getByRole("button",{name:"Tạo kỳ mới"}).getAttribute("aria-expanded"),"false","creation is collapsed on ordinary entry");
    await collapsedForm.getByRole("button",{name:"Tạo kỳ mới"}).click();
    const historicForm=collapsedForm.getByRole("button",{name:"Tạo kỳ thủ công",exact:true});
    await historicForm.waitFor();
    assert.equal(await historicForm.isEnabled(),true,
      "the first historic invoice must be selectable without touching the calendar");
    // Crossing the WEEKLY cutover is disallowed even if the requested start is
    // before the initial MANUAL anchor.
    const crossingRecurring=await must(owner,"POST",historicalApi,{
      expectedScheduleVersion:3,requestKey:randomUUID(),
      startDate:day(-24),endDate:day(-4),
    },409);
    assert.match(crossingRecurring.error,/cắt qua|đổi lịch|ranh giới/);
    // UI accepts an INCLUSIVE last day, while the API persists exclusive end.
    // A user selecting day(-7) must include that day's invoices: DB end day(-6).
    const asDMY=iso=>{
      const [year,month,dayValue]=iso.split("-");
      return Number(dayValue)+"/"+Number(month)+"/"+year;
    };
    await collapsedForm.getByRole("textbox",{name:"Bắt đầu kỳ",exact:true}).fill(asDMY(day(-24)));
    await collapsedForm.getByRole("textbox",{name:"Ngày cuối cùng của kỳ",exact:true}).fill(asDMY(day(-7)));
    assert.equal(await historicForm.isEnabled(),true);
    const createResponse=await observeBrowserPost(owner.page,historicalApi,
      ()=>historicForm.click());
    assert.equal(createResponse.status(),201);
    const preAnchor=await createResponse.json();
    assert.equal(preAnchor.cycle.source,"manual");
    assert.equal(preAnchor.cycle.scheduleRevisionId,eraOne);
    assert.equal(preAnchor.cycle.periodStart,day(-24));
    assert.equal(preAnchor.cycle.periodEnd,day(-6),
      "inclusive input must become exclusive end exactly one day later");
    const expectedLabel=asDMY(day(-24))+" – "+asDMY(day(-7));
    // Server mutation triggers Next.js router.refresh(). Wait for the freshly
    // created period to appear in the management list before navigating away;
    // otherwise WebKit can interrupt a page.goto with the late refresh.
    await owner.page.getByText(expectedLabel,{exact:true}).waitFor();
    // Next's streamed refresh may briefly retain hidden route trees.
    // Wait for the sole visible management region, not an SSR copy.
    const readyPeriods=owner.page.locator('section[aria-labelledby="cycle-lifecycle-title"][aria-busy="false"]:visible');
    await readyPeriods.waitFor();
    assert.equal(await owner.page.locator('section[aria-labelledby="cycle-lifecycle-title"]:visible').count(),1,
      "only one period management region may be visible after synchronization");
    await owner.page.goto(ORIGIN+"/groups/"+historicalGroup+"/cycles");
    await owner.page.getByText(expectedLabel,{exact:true}).waitFor();
    await owner.page.goto(ORIGIN+"/groups/"+historicalGroup+
      "/cycles/"+preAnchor.cycle.id);
    await owner.page.getByText(expectedLabel,{exact:true}).waitFor();
    await owner.page.goto(ORIGIN+"/groups/"+historicalGroup+
      "/manage?section=periods");
    const activeEditCard=owner.page.locator("#cycle-"+preAnchor.cycle.id+":visible");
    await activeEditCard.getByRole("button",{name:"Sửa kỳ",exact:true}).click();
    const editEnd=activeEditCard.getByRole("textbox",{
      name:"Ngày cuối cùng của kỳ",exact:true});
    assert.equal(await editEnd.inputValue(),asDMY(day(-7)),
      "edit form must show the actual last day, not the exclusive bound");
    await activeEditCard.getByRole("textbox",{name:"Bắt đầu kỳ",exact:true}).fill(asDMY(day(-23)));
    const editResponsePromise=owner.page.waitForResponse(response=>
      response.request().method()==="PATCH"&&
      new URL(response.url()).pathname===
        historicalApi+"/"+preAnchor.cycle.id,{timeout:20000});
    await activeEditCard.getByRole("button",{name:"Lưu thay đổi",exact:true}).click();
    const editResponse=await editResponsePromise;
    assert.equal(editResponse.status(),200);
    const modified=await editResponse.json();
    assert.equal(modified.cycle.draftRevision,1);
    assert.equal(modified.cycle.periodStart,day(-23));
    assert.equal(modified.cycle.periodEnd,day(-6));
    const editedCard=owner.page.locator("#cycle-"+preAnchor.cycle.id+":visible");
    await editedCard.getByText(asDMY(day(-23))+" – "+asDMY(day(-7)),{exact:true}).waitFor();
    await editedCard.getByRole("button",{name:"Chuyển sang chờ kiểm tra",exact:true}).click();
    await editedCard.getByText("Chờ kiểm tra",{exact:true}).first().waitFor();
    assert.equal((await pool.query("SELECT state FROM group_settlement_cycles WHERE id=$1",[preAnchor.cycle.id])).rows[0].state,"review");
    const noLaterCutover=await must(owner,"PATCH",
      historicalApi+"/"+preAnchor.cycle.id,{
        expectedVersion:2,expectedDraftRevision:1,
        startDate:day(-23),endDate:day(-4),
      },409);
    assert.match(noLaterCutover.error,/đổi lịch|cắt qua|ranh giới|phiên bản|thay đổi/i);
    // No test may alter a real group, schedule, expense or production ledger.
    if(project.includes("phone")){
      const manifest=await owner.context.request.get(ORIGIN+"/manifest.webmanifest");
      assert.equal(manifest.status(),200);
      await capture(owner.page,project,"resolved-cycle");
    }
  }catch(error){
    // On a browser assertion failure retain screenshots of ONLY synthetic
    // CI test accounts and invoices. Never capture browser trace/network
    // secrets, auth headers, storageState or real financial information.
    for(let i=0;i<users.length;i++){
      const user=users[i];
      if(!user.page.isClosed()){
        await capture(user.page,project,"failure-actor-"+i).catch(()=>{});
      }
    }
    throw error;
  }finally{
    await Promise.allSettled(users.map(u=>u.context.close()));
    await browser.close();
  }
}

test("RR-002 signed Chromium/WebKit browser interactions on disposable PG17",{
  timeout:1000*60*26,
},async t=>{
  const server=spawn(process.execPath,[
    "node_modules/next/dist/bin/next","start","-p",String(port)
  ],{env:{...process.env,BETTER_AUTH_URL:ORIGIN},
    stdio:["ignore","pipe","pipe"]});
  server.stdout.resume();
  server.stderr.resume();
  try{
    await waitForServer(server);
    const scenarios=[
      ["chromium-desktop",playwright.chromium,{
        viewport:{width:1440,height:900},
      }],
      ["webkit-desktop",playwright.webkit,{
        viewport:{width:1440,height:900},
      }],
      ["iphone-simulator",playwright.webkit,{
        ...playwright.devices["iPhone 13"],
      }],
      ["android-phone-simulator",playwright.chromium,{
        ...playwright.devices["Pixel 7"],
      }],
    ];
    // Four real signups TOTAL, not four for each browser engine. A
    // separate disposable browser establishes legitimate Better Auth
    // sessions once, then each profile imports those signed cookies.
    // Waiting on the actual rate limiter is retained as a fallback.
    const bootstrap=await playwright.chromium.launch({headless:true});
    const actors={};
    try{
      for(const tag of ["owner","counterparty","admin","outsider"]){
        const u=await userFor(bootstrap,{viewport:{width:1280,height:800}},tag);
        try{
          actors[tag]={id:u.id,name:u.name,
            storageState:await u.context.storageState()};
        }finally{
          await u.context.close();
        }
      }
    }finally{await bootstrap.close();}
    // Optional focused local replay while fixing a failing browser.
    // By default every profile still runs; a focused replay is NOT proof
    // that the full RR-002 matrix passes.
    const selected=process.env.RR002_PROFILE?.trim()??"";
    assert.ok(!selected||scenarios.some(([name])=>name===selected),
      "RR002_PROFILE must name one supported browser profile");
    for(const [project,engine,options] of scenarios){
      if(selected&&project!==selected)continue;
      await t.test(project,{timeout:1000*60*6},async()=>{
        await scenario(engine,project,options,actors);
        console.log("RR002 browser PASS: "+project);
      });
    }
  }finally{
    server.kill("SIGTERM");
    await pool.end();
    // Avoid logging credentials or original user financial data.
    if(server.exitCode!==null&&server.exitCode!==0)
      console.warn("RR-002 server exited with code "+server.exitCode);
  }
});
