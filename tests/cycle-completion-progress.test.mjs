import {readFileSync} from "node:fs";
import {test} from "node:test";
import assert from "node:assert/strict";

const reconciliation=readFileSync("lib/settlement-cycles/reconciliation.ts","utf8");
const page=readFileSync("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx","utf8");
const panel=readFileSync("components/groups/settlement-cycle-progress.tsx","utf8");
const projection=reconciliation.slice(reconciliation.indexOf("export async function readCycleProgress("));

test("cycle progress uses the existing active-member repeatable read guard and no financial writes",()=>{
  assert.match(reconciliation,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
  assert.match(reconciliation,/m\.user_id=\$3 AND m\.status='active'/);
  assert.match(projection,/return withRead\(groupId,cycleId,actorId/);
  assert.match(projection,/sc031_cycle_ready\(\$1,\$2\)/);
  assert.match(projection,/LEFT JOIN bn005_obligation_balances/);
  assert.doesNotMatch(projection,/\b(?:INSERT INTO|UPDATE|DELETE FROM)\b/i);
  assert.doesNotMatch(projection,/\bLIMIT\s+50\b/);
});
test("progress checks pending requests, invoices and both bilateral blockers",()=>{
  for(const source of ["group_settlement_cycle_snapshot_expenses","group_settlement_cycle_repayments",
    "group_settlement_bilateral_cash_intents","group_settlement_bilateral_heads","sc009_dispute_states"])
    assert.ok(reconciliation.includes(source));
  assert.match(projection,/s\.status='pending'/);
  assert.match(projection,/AS "personalDone"/);
  assert.match(projection,/\$3 IN \(p\.debtor_id,p\.creditor_id\)/);
  assert.match(projection,/g\.owner_id=\$3/);
  assert.match(projection,/gr\.revoked_at IS NULL/);
});
test("progress is a dedicated route, manager diagnostics remain protected and money gates stay intact",()=>{
  assert.equal((page.match(/<SettlementCycleProgress /g)||[]).length,1);
  assert.match(page,/view==="progress"&&/);
  assert.match(page,/href=\{base\+"\?view=progress"\}/);
  assert.match(page,/canManage=\{settings\.canManage\}/);
  assert.match(panel,/if\(!p\.canViewGroupProgress\)return <PersonalCycleStatus/);
  assert.doesNotMatch(page,/aria-label="Trạng thái quyết toán"/);
  assert.match(page,/locked&&!selected\.settlementCompletedAt/);
  assert.match(page,/financialEngineEnabled=\{settings\.effectiveEnabled\}/);
  assert.match(panel,/Bạn đã hoàn tất công nợ/);
  assert.match(panel,/Nhóm vẫn chưa hoàn tất quyết toán/);
  assert.match(panel,/Đang chờ xác nhận tiền/);
  assert.match(panel,/Vì sao kỳ chưa đóng/);
  assert.match(panel,/p\.ready\?/);
  assert.match(projection,/AS "personalOwes"/);
  assert.match(projection,/AS "personalReceives"/);
  assert.match(projection,/AS "personalWaitingForMe"/);
  assert.match(reconciliation,/scope:"personal"/);
  assert.match(reconciliation,/if\(!canManage\)throw fail\(403,"Chỉ người quản lý kỳ được xuất/);
  assert.doesNotMatch(panel,/fetch\(|method:\s*["']POST/);
});


test("active group admins can read all progress pairs, but not acquire settlement mutation rights",()=>{
  assert.match(projection,/\$4::boolean AND EXISTS\(SELECT 1 FROM group_members m/);
  assert.match(projection,/m\.user_id=\$3 AND m\.status='active' AND m\.role='admin'/);
  assert.match(projection,/allowAdminProgress=false/);
  assert.match(page,/readCycleProgress\(groupId,cycleId,user\.id,view==="progress"\)/);
  assert.match(page,/const groupScope=settings\.canManage&&q\.scope==="all"/);
  assert.match(panel,/<ManagedCyclePairs pairs=\{p\.managedPairs\}/);
  assert.match(panel,/if\(!p\.canViewGroupProgress\)/);
});
