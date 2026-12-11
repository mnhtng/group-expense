import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
const g="app/(app)/groups/[groupId]/";
test("UX-02 checks active membership and explicit owner/admin role on the server",()=>{
  const guard=read("lib/groups/financial-read.ts");
  assert.match(guard,/m\.role IN \('owner','admin'\)/);
  assert.match(guard,/m\.status='active'/);
  assert.match(guard,/g\.archived_at IS NULL/);
  assert.doesNotMatch(guard,/group_settlement_manager_grants/);
  const debt=read("lib/debts/service.ts");
  assert.ok(debt.includes("access.canViewAll&&!personalOnly"));
  assert.ok(debt.includes("o.expense_id=$2 AND ($4::boolean OR o.debtor_id=$3 OR o.creditor_id=$3)"));
  assert.ok(debt.includes("o.id=$2 AND ($4::boolean OR o.debtor_id=$3 OR o.creditor_id=$3)"));
  const settlements=read("lib/settlements/service.ts");
  assert.ok(settlements.includes("personalOnly||!access.canViewAll"));
  assert.ok(settlements.includes("s.id=$3 AND ($4::boolean OR s.debtor_id=$1 OR s.creditor_id=$1)"));
});
test("UX-02 defaults managers to personal scope and forged query parameters do not elevate members",()=>{
  const debts=read(g+"debts/page.tsx");
  const history=read(g+"settlements/page.tsx");
  assert.ok(debts.includes('raw==="all"&&totals.canViewAll'));
  assert.ok(debts.includes('totals.canViewAll?[{href:'));
  assert.ok(history.includes('requestedScope!=="all"||!access.canViewAll'));
  assert.ok(history.includes('access.canViewAll&&<SegmentedNav'));
  assert.ok(read(g+"settlements/new/page.tsx").includes("listGroupDebts(groupId,user.id,true)"));
});
test("UX-02 cycle permissions remain distinct from ordinary group financial history",()=>{
  const page=read(g+"cycles/[cycleId]/page.tsx");
  assert.ok(page.includes('const groupScope=settings.canManage&&q.scope==="all"'));
  assert.ok(page.includes("groupHistoryAccess?.canViewAll?"));
  assert.ok(read("components/groups/managed-cycle-pairs.tsx").includes("{historyHref&&<Link"));
});
