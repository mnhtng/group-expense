import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {describeNotification} from "../lib/notifications/presentation.ts";
const notice=(kind,extra={})=>({kind,title:"Nội dung gốc",body:"Văn bản gốc 1.000 đ",...extra});

test("payment cards use exact structured money, not notification prose",()=>{
  const n=describeNotification(notice("settlement_confirmed",{amountMinor:"9007199254740993",direction:"receive"}));
  assert.equal(n.amount,new Intl.NumberFormat("vi-VN").format(9007199254740993n)+" đ");
  assert.equal(n.directionLabel,"Khoản bạn nhận");
  assert.equal(n.tone,"success");
  assert.equal(n.detail,undefined);
  const old=describeNotification(notice("settlement_requested"));
  assert.equal(old.amount,null);
  assert.equal(old.detail,"Văn bản gốc 1.000 đ");
});
test("read status never changes the underlying notification event",()=>{
  const n=notice("settlement_requested",{amountMinor:"12345",direction:"pay"});
  assert.deepEqual(describeNotification({...n,readAt:null}),describeNotification({...n,readAt:"2026-12-08"}));
  assert.equal(describeNotification(n).status,"Cần xác nhận");
  assert.equal(describeNotification(notice("settlement_rejected")).tone,"danger");
});
test("netting, reminders, and unknown events do not masquerade as cash",()=>{
  const zero=describeNotification(notice("setoff_applied",{title:"Đã tự động bù trừ 0đ",amountMinor:"123"}));
  assert.equal(zero.amount,null);
  assert.equal(zero.status,"0đ chuyển tiền");
  assert.equal(describeNotification(notice("setoff_decision",{body:"Đề xuất đã bị từ chối."})).status,"Đã từ chối");
  assert.equal(describeNotification(notice("cycle_reminder")).detail,"Văn bản gốc 1.000 đ");
  assert.equal(describeNotification(notice("future_kind")).detail,"Văn bản gốc 1.000 đ");
});
test("inbox uses one accessible actionable card and recipient-scoped structured fields",()=>{
  const service=readFileSync("lib/notifications/service.ts","utf8");
  const inbox=readFileSync("components/notifications/notification-inbox.tsx","utf8");
  const card=readFileSync("components/notifications/notification-card.tsx","utf8");
  assert.match(service,/AND \$1 IN \(s\.debtor_id,s\.creditor_id\)/);
  assert.match(service,/WHERE n\.recipient_id=\$1 AND n\.dismissed_at IS NULL/);
  assert.match(inbox,/<NotificationCard row=\{row\}/);
  assert.match(inbox,/clearRead/);
  assert.match(card,/aria-label="Chưa đọc"/);
  assert.match(card,/formatDateTimeDMY\(row\.createdAt\)/);
  assert.match(card,/onClick=\{onOpen\}/);
});


test("mobile notification cards keep title and amount in the same compact row",()=>{
  const card=readFileSync("components/notifications/notification-card.tsx","utf8");
  assert.match(card,/min-h-\[72px\]/);
  assert.match(card,/size-8 shrink-0/);
  assert.match(card,/flex-wrap items-baseline justify-between/);
  assert.match(card,/<strong[^>]*>\{p\.title\}<\/strong>\s*\{p\.amount&&<strong/);
  assert.match(card,/title=\{metadata\}/);
  assert.match(card,/\{p\.detail&&/);
  assert.doesNotMatch(card,/text-xl|space-y-1\.5|width="16" height="16"/);
});
