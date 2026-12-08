import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
test("frozen snapshot and live balances are explicitly distinguished",()=>{
  const panel=read("components/groups/settlement-snapshot-panel.tsx");
  assert.match(panel,/data\.state==="locked"\?"Còn phải trả \(lúc chốt\)":"Còn phải trả"/);
  assert.match(panel,/formatDateTimeDMY\(data\.sealedAt\)/);
  assert.match(panel,/Xem công nợ hiện tại/);
  assert.match(panel,/view=check/);
});
test("pending labels are per request kind, never a blanket bilateral note",()=>{
  const panel=read("components/groups/settlement-cycle-progress.tsx");
  assert.match(panel,/row\.kind==="bilateral"\?"Yêu cầu bù nợ đang chờ chưa làm giảm công nợ gốc\.":"Yêu cầu thanh toán đang chờ xác nhận chưa làm giảm công nợ gốc\."/);
  assert.match(panel,/\{hasPendingCash&&/);
  assert.match(panel,/\{hasPendingBilateral&&/);
  assert.doesNotMatch(panel,/<p className="mt-2 app-caption">Yêu cầu bù nợ đang chờ/);
});
test("unknown unread is distinct from confirmed zero and never opens read-all",()=>{
  assert.match(read("components/notifications/notification-unread-provider.tsx"),/useState<number\|null>\(null\)/);
  assert.match(read("components/notifications/notification-inbox.tsx"),/unread===null\?"Chưa tải số thông báo"/);
  assert.match(read("components/notifications/notification-nav.tsx"),/unread!==null&&unread>0/);
});
test("period creation stays compact with valid date defaults; completed overview links to dedicated progress",()=>{
  const panel=read("components/groups/settlement-cycle-lifecycle-panel.tsx");
  assert.match(panel,/candidate<=today/);
  assert.match(panel,/!cycles\.some\(c=>start<c\.periodEnd&&end>c\.periodStart\)/);
  assert.match(panel,/setFormOpen\(true\)/);
  assert.match(panel,/<div ref=\{formRef\} id="manual-cycle-form"/);
  const detail=read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx");
  assert.match(detail,/const progress=locked&&\(\["overview","progress"\]\.includes\(view\)/);
  assert.match(detail,/view==="progress"&&/);
  assert.match(detail,/href=\{base\+"\?view=progress"\}/);
});
