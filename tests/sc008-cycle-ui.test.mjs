import {assertDefaultEngineDisabled} from './helpers/engine-release-policy.mjs';
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(path)=>readFileSync(path,"utf8");

test("SC-008 has a member-visible mobile cycle list and contextual cycle detail",()=>{
  const group=read("app/(app)/groups/[groupId]/manage/page.tsx");
  const list=read("app/(app)/groups/[groupId]/cycles/page.tsx");
  const detail=read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx");
  assert.match(group,/href=\{base\+"\/cycles"\}/);
  assert.match(list,/requireUser\(\)/);
  assert.match(list,/getGroupDetails\(groupId,user\.id\)/);
  assert.match(list,/getSettlementSettings\(groupId,user\.id\)/);
  assert.match(list,/records\.cycles\.map/);
  assert.match(list,/min-h-24/);
  assert.doesNotMatch(list,/aria-label="Trạng thái quyết toán"|Thanh toán theo kỳ chưa hoạt động/);
  assert.match(list,/setting\.canManage&&/);
  assert.match(detail,/getGroupDetails\(groupId,user\.id\)/);
  assert.match(detail,/listMembers\(groupId,user\.id\)/);
  assert.match(detail,/getSettlementSettings\(groupId,user\.id\)/);
  assert.match(detail,/readCycleSources\(groupId,selected,user\.id,page\)/);
  assert.match(detail,/SettlementCycleSourceList/);
  assert.match(detail,/SettlementCycleFinancePanel/);
  assert.match(detail,/SettlementLateInvoicePanel/);
  assert.match(detail,/settings\.canManage/);
});

test("SC-008 every old cycle remains readable by direct authorized ID, history paginates",()=>{
  const life=read("lib/settlement-cycles/lifecycle.ts");
  const list=read("app/(app)/groups/[groupId]/cycles/page.tsx");
  const detail=read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx");
  assert.match(life,/export async function getSettlementCycleById/);
  assert.match(life,/export async function listSettlementCycleHistoryPage/);
  assert.ok(life.includes("getSettlementSettings(groupId,actorId)"));
  assert.ok(life.includes("LIMIT 50 OFFSET $2"));
  assert.match(list,/Phân trang lịch sử kỳ/);
  assert.ok(list.includes("records.totalPages"));
  assert.ok(detail.includes("getSettlementCycleById(groupId,cycleId,user.id)"));
  assert.ok(!detail.includes("listSettlementCycles(groupId,user.id,100)"));
  for(const page of [list,detail]){
    assert.ok(page.includes("getMemberRole(groupId,user.id)"));
    assert.ok(page.includes("if(!await getMemberRole(groupId,user.id))notFound()"));

  }
});

test("SC-008 source list derives totals from ORIGINAL unpaginated BN-005 source, never displayed page",()=>{
  const source=read("lib/settlement-cycles/ui-read.ts");
  const ui=read("components/groups/settlement-cycle-source-list.tsx");
  assert.match(source,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
  assert.match(source,/m\.status='active'/);
  assert.match(source,/c\.state='locked'/);
  assert.match(source,/group_settlement_cycle_snapshot_obligations src/g);
  assert.match(source,/JOIN bn005_obligation_balances b/);
  assert.match(source,/sum\(b\.confirmed_cash_minor\)/);
  assert.match(source,/sum\(b\.confirmed_setoff_minor\)/);
  assert.match(source,/sum\(b\.pending_cash_minor\)/);
  assert.match(source,/LIMIT 50 OFFSET \$3/);
  assert.match(source,/originalMinor\)-BigInt\(totals\.cashMinor\)/);
  assert.match(ui,/source\.totals/);
  assert.match(ui,/source\.lines\.map/);
  assert.match(ui,/line\.obligationId/);
  assert.match(ui,/\/expenses\/\$\{line\.expenseId\}/);
  assert.match(ui,/Tiền đã xác nhận/);
  assert.match(ui,/Đã bù nợ/);
  assert.match(ui,/Chờ xác nhận/);
  assert.match(ui,/Nhập muộn/);
  assert.match(ui,/aria-label="Phân trang nguồn công nợ"/);
  assert.doesNotMatch(ui,/source\.lines\.reduce|Number\(line\.outstandingMinor\)/);
});

test("SC-008 never enables money through frontend opt-in, and requires real pairwise consent",()=>{
  const view=read("components/groups/settlement-cycle-finance-panel.tsx");
  assertDefaultEngineDisabled();
  assert.match(view,/const financeReady=financialEngineEnabled&&requestedEnabled/);
  assert.match(view,/bilateralEnabled&&counterparts\.length>0/);
  assert.match(view,/key=\{other\}/);
  assert.match(view,/intent\?\.status==="pending"/);
  assert.match(view,/canStart\|\|canConfirm/);
  assert.match(view,/run\(canConfirm\?"confirm":"start"\)/);
  assert.match(view,/disabled=\{saving\|\|refreshing\|\|!enabled\}/);
  assert.match(view,/crypto\.randomUUID\(\)/);
  assert.match(view,/e\.status===409/);
  assert.match(view,/Đã bù/);
  assert.match(view,/aria-label=\{s\.pairSettled/);
  assert.match(view,/pair-cash/);
  assert.match(view,/Đã chuyển tiền/);
  assert.match(view,/Đã nhận tiền/);
  assert.doesNotMatch(view,/quick-setoff|Đồng ý bù nợ/);
  assert.match(view,/Xem hóa đơn trong kỳ/);
  assert.doesNotMatch(view,/Chứng từ <code|obligationId\}/);
  assert.doesNotMatch(view,/Tôi đã kiểm tra người và số tiền/);
  assert.doesNotMatch(view,/<details|<summary|window\.confirm\(/i);
  assert.doesNotMatch(view,/financialEngineEnabled\s*=\s*true/);
});

test("SC-008 audits original late source without duplicating debt, only authorized manager may assign",()=>{
  const late=read("components/groups/settlement-late-invoice-panel.tsx");
  const service=read("lib/settlement-cycles/adjustments.ts");
  assert.match(late,/data\.canManage&&canManage/);
  assert.match(late,/selected\.expenseVersion/);
  assert.match(late,/expectedExpenseVersion/);
  assert.match(late,/requestKey:keyRef\.current/);
  assert.match(late,/original|hóa đơn gốc|Nhập muộn/i);
  assert.match(late,/!accepted\|\|busy/);
  assert.match(service,/withAuthorizedCycleManager\(groupId,actorId/);
  assert.doesNotMatch(late,/amountMinor:|status:"confirmed"/);
});


test("cycle history separates durable completion and restricts drafts at every read boundary",()=>{
  const life=read("lib/settlement-cycles/lifecycle.ts");
  const list=read("app/(app)/groups/[groupId]/cycles/page.tsx");
  const detail=read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx");
  const manage=read("components/groups/settlement-cycle-lifecycle-panel.tsx");
  assert.ok(life.includes("const visibility=permissions.canManage?\"\":\" AND state='locked'\""));
  assert.ok(life.includes('tab==="completed"?completion:"NOT "+completion'));
  assert.ok(life.includes("group_settlement_cycle_completions done"));
  assert.ok(life.includes("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"));
  assert.equal(life.split("AND ($3::boolean OR state='locked')").length-1,2);
  assert.ok(list.includes('listSettlementCycleHistoryPage(groupId,user.id,page,tab)'));
  assert.ok(list.includes('label:"Đã hoàn tất"'));
  assert.ok(list.includes('label:"Chưa hoàn tất"'));
  assert.ok(list.includes('pageHref(records.page-1)'));
  assert.ok(list.includes('pageHref(records.page+1)'));
  assert.ok(detail.includes('if(!locked&&!settings.canManage)notFound()'));
  assert.ok(detail.includes('selected.settlementCompletedAt?"completed":"active"'));
  assert.ok(manage.includes('const activeCycles=cycles.filter(c=>!c.settlementCompletedAt)'));
  assert.ok(manage.includes('activeCycles.map(cycle=>'));
});


test("personal bilateral selector and cash preview never reveal unrelated pairs to ordinary members",()=>{
  const ui=read("components/groups/settlement-cycle-finance-panel.tsx");
  const page=read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx");
  const cash=read("lib/settlement-cycles/repayments.ts");
  const bilateral=read("lib/settlement-cycles/proposals.ts");
  assert.ok(ui.includes('aria-label="Bù nợ của tôi"'));
  assert.ok(ui.includes('cards.map(({member})=><option'));
  assert.ok(!ui.includes('counterparts.map(x=><option'));
  assert.ok(ui.includes('partyAId:me,partyBId:member.id'));
  assert.ok(page.includes('const groupScope=settings.canManage&&q.scope==="all"'));
  assert.ok(cash.includes('AND ($3::boolean OR src.debtor_id=$4 OR src.creditor_id=$4)'));
  assert.ok(cash.includes('allowed.rows[0].canManage,actorId'));
  assert.ok(cash.includes('gr.revoked_at IS NULL'));
  assert.ok(cash.includes('actorId!==input.debtorId&&actorId!==input.creditorId'));
  assert.ok(bilateral.includes('if(actorId!==low&&actorId!==high)throw err(403'));
});


test("cash scope shares server authorization and the manager group view is read only",()=>{
  const page=read("app/(app)/groups/[groupId]/cycles/[cycleId]/page.tsx");
  const ui=read("components/groups/settlement-cycle-finance-panel.tsx");
  const managed=read("components/groups/managed-cycle-pairs.tsx");
  const history=read("app/(app)/groups/[groupId]/settlements/page.tsx");
  const settlements=read("lib/settlements/service.ts");
  assert.ok(page.includes('mode==="cash"&&groupScope'));
  assert.ok(page.includes('label={mode==="cash"?"Phạm vi trả tiền":"Phạm vi bù nợ"}'));
  assert.ok(page.includes('listCycleBatchRepayments(groupId,cycleId,user.id)'));
  assert.ok(page.includes('pendingDetails.filter(row=>row.kind==="cash")'));
  assert.ok(ui.includes('aria-label="Trả tiền của tôi"'));
  assert.ok(ui.includes('p.debtorId===userId||p.creditorId===userId'));
  assert.ok(ui.includes('p.debtorId!==userId&&p.creditorId!==userId'));
  assert.ok(ui.includes('/settlements?scope=personal'));
  assert.ok(managed.includes('aria-label="Trả tiền toàn nhóm"'));
  assert.doesNotMatch(managed,/<button|onClick=|method:\s*["']POST/);
  assert.ok(history.includes('listGroupSettlements(groupId, user.id, personalOnly)'));
  assert.ok(settlements.includes('NOT $3::boolean OR s.debtor_id=$1 OR s.creditor_id=$1'));
});
