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
test("overview and repayment display progress but retain existing money-action gates",()=>{
  assert.equal((page.match(/<SettlementCycleProgress /g)||[]).length,2);
  assert.match(page,/locked&&!selected\.settlementCompletedAt/);
  assert.match(page,/financialEngineEnabled=\{settings\.effectiveEnabled\}/);
  assert.match(panel,/Bạn đã hoàn tất công nợ/);
  assert.match(panel,/Nhóm vẫn chưa hoàn tất quyết toán/);
  assert.match(panel,/Đang chờ xác nhận tiền/);
  assert.match(panel,/Vì sao kỳ chưa đóng/);
  assert.match(panel,/p\.ready\?/);
  assert.doesNotMatch(panel,/fetch\(|method:\s*["']POST/);
});
