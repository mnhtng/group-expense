import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {personalExpenseShare,groupPersonalDebtSummary} from "../lib/expenses/display-ux.ts";
const read=p=>readFileSync(p,"utf8");
const base="app/(app)/groups/[groupId]/";
test("UX-05 separates allocated personal expenses from money advanced",()=>{
  const items=[{shares:[{userId:"A",amountMinor:"9007199254740993"},{userId:"B",amountMinor:"50000"}]},{shares:[{userId:"A",amountMinor:"10000"}]}];
  assert.equal(personalExpenseShare(items,"A"),"9007199254750993");
  assert.equal(personalExpenseShare(items,"B"),"50000");
  assert.equal(personalExpenseShare(items,"C"),"0");
});
test("group overview sums each debt direction independently and never nets across people",()=>{
  const m=groupPersonalDebtSummary([{groupId:"g",direction:"pay",amountMinor:"350000"},{groupId:"g",direction:"receive",amountMinor:"100000"},{groupId:"h",direction:"receive",amountMinor:"50000"},{groupId:"g",direction:"pay",amountMinor:"10000"}]);
  assert.deepEqual(m.get("g"),{pay:360000n,receive:100000n});
  assert.deepEqual(m.get("h"),{pay:0n,receive:50000n});
});
test("group spend is uncapped, excludes deleted expenses and requires active membership",()=>{
  const s=read("lib/expenses/service.ts").split("export async function getGroupSpendingSummary")[1];
  assert.match(s,/e\.deleted_at IS NULL AND g\.archived_at IS NULL/);
  assert.match(s,/m\.user_id=\$2 AND m\.status='active'/);
  assert.match(s,/sum\(total_minor\).*FROM visible/);
  assert.match(s,/JOIN expense_item_shares s ON s\.item_id=i\.id AND s\.user_id=\$2/);
  assert.doesNotMatch(s,/LIMIT|INSERT INTO|UPDATE expenses|DELETE FROM/);
});
test("personal expense detail is default and group scope requires authorization",()=>{
  const s=read(base+"expenses/[expenseId]/page.tsx");
  assert.match(s,/const showAll=access\.canViewAll&&scope==="all"/);
  assert.match(s,/const displayedDebts=showAll\?debts:personalDebts/);
  assert.match(s,/personalExpenseShare\(expense\.items,user\.id\)/);
  assert.match(s,/\{access\.canViewAll&&<section className="app-panel space-y-4"/);
  assert.match(s,/!completed&&allSettled&&canEdit&&<CompleteExpenseButton/);
});
test("expense list uses stable pagination and keeps completion priority",()=>{
  const s=read(base+"page.tsx");
  assert.match(s,/listExpenses\(groupId,user\.id,filter,page\)/);
  assert.match(s,/page\*100<count/);
  assert.match(s,/Phần của bạn/);
  assert.match(s,/Tổng chi nhóm/);
  assert.doesNotMatch(s,/counts\.active\}\)|counts\.completed\}\)/);
});
test("notification actions remain deliberate; unread number is not a second visible counter",()=>{
  const s=read("components/notifications/notification-inbox.tsx");
  assert.match(s,/aria-label="Thao tác thông báo"/);
  assert.match(s,/aria-expanded=\{actionsOpen\}/);
  assert.match(s,/className="sr-only"/);
  assert.match(s,/hidden=\{!actionsOpen\}/);
  assert.match(s,/if\(await clearRead\(\)\)setConfirmClear\(false\)/);
  assert.match(s,/disabled=\{mutating\|\|unread===null\|\|unread===0\}/);
});
