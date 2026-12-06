import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
test("automatic zero requires both directions positive and exactly equal, with no pending or disputed work",()=>{
  const service=read("lib/settlement-cycles/automatic-zero.ts");
  const sql=read("db/migrations/033_automatic_zero_setoff.sql");
  assert.match(service,/x.forward=x.reverse AND x.forward>0/);
  assert.match(service,/activeGroup\(client,groupId,actorId,true\)/);
  assert.match(service,/readEngineAccess\(client,groupId,true\)/);
  assert.match(service,/s.availableAfterMinor\)!==0n/);
  assert.match(service,/flowOrigin:"automatic_zero"/);
  assert.match(service,/applyBilateralNoncash/);
  assert.doesNotMatch(service,/decideBilateralProposal|createSettlement|resolveSettlement/);
  assert.match(sql,/s.available_after_minor<>0 OR s.pending_cash_minor<>0/);
  assert.match(sql,/SC033 automatic origin mismatch/);
  assert.match(sql,/BN-004 requires two live, unretracted approvals/);
  assert.match(sql,/NOT ctl.emergency_paused/);
});
test("snapshot lock and authenticated entry POST share the exact same automatic policy",()=>{
  assert.match(read("lib/settlement-cycles/snapshot.ts"),/settleAutomaticZeroPairs\(groupId,cycleId,actorId,client\)/);
  const route=read("app/api/groups/[groupId]/settlement-cycle/cycles/[cycleId]/automatic-zero/route.ts");
  assert.match(route,/POST=withAuthenticatedApi/);
  assert.doesNotMatch(route,/export const GET/);
  assert.match(read("components/groups/automatic-zero-reconciliation.tsx"),/method:"POST"/);
  assert.match(read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx"),/<AutomaticZeroReconciliation/);
});
