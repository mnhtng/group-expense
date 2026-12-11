import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {describeNotification} from "../lib/notifications/presentation.ts";
const read=p=>readFileSync(p,"utf8");
const g="app/(app)/groups/[groupId]/";
test("UX-01 uses consistent payable and receivable labels",()=>{
  for(const p of ["app/(app)/debts/page.tsx",g+"debts/page.tsx"]){
    assert.ok(read(p).includes('label:"Cần trả"'));
    assert.ok(read(p).includes('label:"Cần nhận"'));
  }
});
test("UX-01 distinguishes settlement configuration and activation",()=>{
  const owner=read("components/groups/settlement-owner-engine-panel.tsx");
  const settings=read("components/groups/settlement-cycle-settings-panel.tsx");
  assert.match(owner,/Mở thanh toán theo kỳ/);
  assert.match(settings,/Bật quyết toán/);
  assert.doesNotMatch(owner+settings,/Financial Engine/);
});
test("UX-01 pending settlement requires counterparty, not payment completion",()=>{
  const detail=read(g+"settlements/[settlementId]/page.tsx");
  assert.match(detail,/Chờ bạn xác nhận/);
  assert.match(detail,/Công nợ chưa thay đổi/);
  assert.match(detail,/confirmed:"Đã hoàn tất"/);
});
test("UX-01 preserves old notifications and separates locked cycles from completed payments",()=>{
  const n=(kind,extra={})=>describeNotification({kind,title:"Cũ",body:"Cũ",...extra});
  assert.equal(n("cycle_locked").status,"Đã chốt số liệu");
  assert.equal(n("settlement_requested").status,"Cần xác nhận");
  assert.equal(n("settlement_confirmed").status,"Hai bên đã xác nhận");
  assert.equal(n("setoff_applied",{title:"Đã tự động bù trừ 0đ",amountMinor:"1000"}).amount,null);
  assert.equal(n("setoff_decision",{body:"Đề xuất đã bị từ chối."}).status,"Đã từ chối");
});
