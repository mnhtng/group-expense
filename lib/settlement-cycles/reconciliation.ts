import "server-only";
import {readEngineAccess} from "@/lib/settlement-cycles/engine";
import {pool} from "@/lib/db/pool";
import type {PoolClient} from "pg";
import {SettlementSettingsError} from "@/lib/settlement-cycles/settings";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fail=(status:400|403|404|409,message:string)=>
  new SettlementSettingsError(status,message);
const ids=(groupId:string,cycleId:string)=>{
  if(!UUID.test(groupId)||!UUID.test(cycleId))throw fail(400,"Mã kỳ hoặc nhóm không hợp lệ.");
};
const MAX_EXPORT=20000;
const asMoney=(v:string)=>BigInt(v);
// Pending transfer requests, distinct from gross obligation reservations.
// A paired intent has no ordinary settlement until final confirmation.
const pendingCashProjection=`  SELECT s.id::text AS id,'cash' AS kind,s.debtor_id,s.creditor_id,s.initiated_by,
    sum(a.amount_minor)::text AS amount
  FROM group_settlement_cycle_snapshot_obligations src
  JOIN settlement_allocations a ON a.obligation_id=src.obligation_id AND a.group_id=src.group_id
  JOIN settlements s ON s.id=a.settlement_id AND s.group_id=src.group_id
  WHERE src.group_id=$1 AND src.cycle_id=$2 AND s.status='pending'
  GROUP BY s.id
  UNION ALL
  SELECT s.id::text,'cash',s.debtor_id,s.creditor_id,s.initiated_by,s.amount_minor::text
  FROM group_settlement_cycle_repayments cr JOIN settlements s ON s.id=cr.settlement_id
  WHERE cr.group_id=$1 AND cr.cycle_id=$2 AND s.status='pending'
    AND NOT EXISTS (
      SELECT 1 FROM group_settlement_cycle_snapshot_obligations src
      JOIN settlement_allocations a ON a.obligation_id=src.obligation_id AND a.group_id=src.group_id
      WHERE src.group_id=$1 AND src.cycle_id=$2 AND a.settlement_id=s.id
    )
  UNION ALL
  SELECT ci.id::text,'bilateral',coalesce(ci.debtor_id,ci.party_low),coalesce(ci.creditor_id,ci.party_high),ci.initiated_by,ci.amount_minor::text
  FROM group_settlement_bilateral_cash_intents ci
  WHERE ci.group_id=$1 AND ci.cycle_id=$2 AND ci.status='pending'`;
export type CycleReconciliation={
  scope:"group";
  cycleId:string;state:string;sourceCount:number;
  originalMinor:string;confirmedCashMinor:string;
  confirmedSetoffMinor:string;pendingCashMinor:string;
  outstandingMinor:string;availableMinor:string;
  unresolvedDisputes:number;pendingCashRequests:number;pendingTransferMinor:string;
  uncompletedInvoices:number;currentProposals:number;
  readyForManualReview:boolean;financialEngineEnabled:boolean;
  settlementCompletedAt:string|null;settlementCompletionOrigin:"automatic"|"backfill"|null;
};
export type PersonalCycleReconciliation={
  scope:"personal";cycleId:string;state:string;settlementCompletedAt:string|null;
  owesMinor:string;receivesMinor:string;pendingTransferMinor:string;pendingCashRequests:number;
};
export type CycleReport=CycleReconciliation|PersonalCycleReconciliation;
export type CycleAuditEvent={
  id:string;kind:string;eventType:string;actorId:string|null;
  at:string;subjectId:string;description:string;
};
const auditUnion=`
 SELECT ev.id,'cycle' AS kind,ev.event_type AS "eventType",
    ev.actor_id AS "actorId",ev.recorded_at AS at,
    ev.cycle_id::text AS "subjectId",
    'Thay đổi trạng thái kỳ' AS description
 FROM group_settlement_cycle_events ev
 WHERE ev.group_id=$1 AND ev.cycle_id=$2
 UNION ALL
 SELECT done.cycle_id,'cycle_completed',done.origin,done.triggered_by,
   done.completed_at,done.cycle_id::text,'Kỳ quyết toán đã hoàn tất'
 FROM group_settlement_cycle_completions done
 WHERE done.group_id=$1 AND done.cycle_id=$2
 UNION ALL
 SELECT p.id,'proposal','created',p.created_by,p.created_at,
    p.id::text,'Đề xuất bù trừ phi tiền mặt'
 FROM group_settlement_bilateral_proposals p
 WHERE p.group_id=$1 AND p.cycle_id=$2
   AND $3 IN(p.party_low,p.party_high)
 UNION ALL
 SELECT ev.id,'decision',ev.event_type,ev.actor_id,ev.recorded_at,
    ev.proposal_id::text,'Đồng thuận bù trừ hai người'
 FROM group_settlement_bilateral_decision_events ev
 WHERE ev.group_id=$1 AND ev.cycle_id=$2 AND
   $3 IN(ev.party_low,ev.party_high)
 UNION ALL
 SELECT app.id,'noncash','applied',app.applied_by,app.created_at,
   app.proposal_id::text,'Đã bù trừ phi tiền mặt, không chuyển khoản'
 FROM group_settlement_bilateral_applications app
 WHERE app.group_id=$1 AND app.cycle_id=$2
   AND $3 IN(app.party_low,app.party_high)
 UNION ALL
 SELECT e.id,'cash',e.event_type,e.actor_id,e.recorded_at,
   e.settlement_id::text,'Yêu cầu/đồng thuận thanh toán tiền mặt'
 FROM settlement_events e
 JOIN group_settlement_cycle_repayments cr ON cr.settlement_id=e.settlement_id
 WHERE cr.group_id=$1 AND cr.cycle_id=$2
   AND $3 IN(cr.debtor_id,cr.creditor_id)
 UNION ALL
 SELECT adj.id,'late_invoice','attributed',adj.actor_id,adj.created_at,
   adj.expense_id::text,'Hóa đơn gốc nhập muộn được gán kỳ'
 FROM group_settlement_cycle_adjustments adj
 WHERE adj.group_id=$1 AND adj.target_cycle_id=$2
 UNION ALL
 SELECT d.id,'dispute','opened',d.reporter_id,d.created_at,
   d.obligation_id::text,'Tranh chấp nghĩa vụ gốc, không sửa tiền'
 FROM group_settlement_cycle_disputes d
 WHERE d.group_id=$1 AND d.cycle_id=$2
   AND $3 IN(d.reporter_id,d.counterparty_id)
 UNION ALL
 SELECT ev.id,'dispute',ev.event_type,ev.actor_id,ev.recorded_at,
   ev.dispute_id::text,'Trao đổi và đối soát tranh chấp'
 FROM group_settlement_cycle_dispute_events ev
 JOIN group_settlement_cycle_disputes d ON d.id=ev.dispute_id
 WHERE d.group_id=$1 AND d.cycle_id=$2
   AND $3 IN(d.reporter_id,d.counterparty_id)
`;
async function withRead<T>(groupId:string,cycleId:string,actorId:string,
 work:(c:PoolClient,cycleState:string,canManage:boolean)=>Promise<T>):Promise<T>{
  ids(groupId,cycleId);
  const c=await pool.connect();
  try{
    await c.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const r=await c.query<{state:string;canManage:boolean}>(`
      SELECT cy.state,(g.owner_id=$3 OR EXISTS(SELECT 1 FROM group_settlement_manager_grants gr
        WHERE gr.group_id=g.id AND gr.user_id=$3 AND gr.revoked_at IS NULL)) AS "canManage"
      FROM group_settlement_cycles cy
      JOIN groups g ON g.id=cy.group_id AND g.archived_at IS NULL
      JOIN group_members m ON m.group_id=cy.group_id
        AND m.user_id=$3 AND m.status='active'
      WHERE cy.group_id=$1 AND cy.id=$2 AND cy.cancelled_at IS NULL`,[groupId,cycleId,actorId]);
    if(!r.rows[0])throw fail(404,"Không tìm thấy kỳ hoặc bạn không thuộc nhóm.");
    const value=await work(c,r.rows[0].state,r.rows[0].canManage);
    await c.query("COMMIT");return value;
  }catch(e){await c.query("ROLLBACK");throw e;}
  finally{c.release();}
}
async function summary(c:PoolClient,groupId:string,cycleId:string){
  const r=await c.query<{
    sourceCount:number;originalMinor:string;confirmedCashMinor:string;
    confirmedSetoffMinor:string;pendingCashMinor:string;
    outstandingMinor:string;availableMinor:string;
  }>(`SELECT count(*)::int AS "sourceCount",
     coalesce(sum(b.original_minor),0)::text AS "originalMinor",
     coalesce(sum(b.confirmed_cash_minor),0)::text AS "confirmedCashMinor",
     coalesce(sum(b.confirmed_setoff_minor),0)::text AS "confirmedSetoffMinor",
     coalesce(sum(b.pending_cash_minor),0)::text AS "pendingCashMinor",
     coalesce(sum(b.outstanding_minor),0)::text AS "outstandingMinor",
     coalesce(sum(b.available_minor),0)::text AS "availableMinor"
     FROM group_settlement_cycle_snapshot_obligations so
     JOIN bn005_obligation_balances b ON b.obligation_id=so.obligation_id
     WHERE so.group_id=$1 AND so.cycle_id=$2`,[groupId,cycleId]);
  return r.rows[0];
}
export async function readCycleReconciliation(groupId:string,cycleId:string,actorId:string):Promise<CycleReport>{
  return withRead<CycleReport>(groupId,cycleId,actorId,async(c,state,canManage)=>{
    if(!canManage){
      // The member report exposes only own directions and actual pending
      // transfer requests; never group diagnostics or unrelated pairs.
      const personal=await c.query<Omit<PersonalCycleReconciliation,"scope"|"cycleId"|"state"|"settlementCompletedAt"> & {completedAt:Date|null}>(`
        WITH pending AS (${pendingCashProjection})
        SELECT
          (SELECT coalesce(sum(b.outstanding_minor),0)::text
            FROM group_settlement_cycle_snapshot_obligations src JOIN bn005_obligation_balances b ON b.obligation_id=src.obligation_id
            WHERE src.group_id=$1 AND src.cycle_id=$2 AND src.debtor_id=$3) AS "owesMinor",
          (SELECT coalesce(sum(b.outstanding_minor),0)::text
            FROM group_settlement_cycle_snapshot_obligations src JOIN bn005_obligation_balances b ON b.obligation_id=src.obligation_id
            WHERE src.group_id=$1 AND src.cycle_id=$2 AND src.creditor_id=$3) AS "receivesMinor",
          (SELECT coalesce(sum(amount::numeric),0)::text FROM pending WHERE $3 IN(debtor_id,creditor_id)) AS "pendingTransferMinor",
          (SELECT count(*)::int FROM pending WHERE $3 IN(debtor_id,creditor_id)) AS "pendingCashRequests",
          (SELECT completed_at FROM group_settlement_cycle_completions WHERE group_id=$1 AND cycle_id=$2) AS "completedAt"
      `,[groupId,cycleId,actorId]);
      const {completedAt,...money}=personal.rows[0];
      return {scope:"personal",cycleId,state,...money,settlementCompletedAt:completedAt?.toISOString()??null};
    }
    const money=await summary(c,groupId,cycleId);
    if(asMoney(money.originalMinor)-asMoney(money.confirmedCashMinor)-
       asMoney(money.confirmedSetoffMinor)!==asMoney(money.outstandingMinor)||
       asMoney(money.outstandingMinor)-asMoney(money.pendingCashMinor)
       !==asMoney(money.availableMinor)||asMoney(money.availableMinor)<0n)
       throw fail(409,"Sổ công nợ gốc không cân bằng, cần đối soát trước.");
    const checks=await c.query<{unresolvedDisputes:number;
      pendingCashRequests:number;pendingTransferMinor:string;uncompletedInvoices:number;
      currentProposals:number}>(`
      WITH pending AS (${pendingCashProjection})
      SELECT
       (SELECT count(*)::int FROM sc009_dispute_states d
        WHERE d.group_id=$1 AND d.cycle_id=$2
          AND d.status IN('open','awaiting_reporter'))
         AS "unresolvedDisputes",
       (SELECT count(*)::int FROM pending) AS "pendingCashRequests",
       (SELECT coalesce(sum(amount::numeric),0)::text FROM pending) AS "pendingTransferMinor",
       (SELECT count(*)::int FROM group_settlement_cycle_snapshot_expenses se
        JOIN expenses e ON e.id=se.expense_id
        WHERE se.group_id=$1 AND se.cycle_id=$2 AND e.completed_at IS NULL)
         AS "uncompletedInvoices",
       (SELECT count(*)::int FROM group_settlement_bilateral_heads h
        JOIN group_settlement_bilateral_proposals p ON p.id=h.current_proposal_id
        WHERE h.group_id=$1 AND h.cycle_id=$2
          AND p.created_at>now()-interval '72 hours'
          AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_applications app
            WHERE app.proposal_id=p.id)
          AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_decision_events ev
            WHERE ev.proposal_id=p.id AND ev.event_type IN
              ('reject','revoke','invalidated','expired')))
         AS "currentProposals"`,[groupId,cycleId]);
    const v=checks.rows[0];
    const completion=await c.query<{completedAt:Date;origin:"automatic"|"backfill"}>(
      `SELECT completed_at AS "completedAt",origin
       FROM group_settlement_cycle_completions
       WHERE group_id=$1 AND cycle_id=$2`,[groupId,cycleId]);
    const done=completion.rows[0];
    return {scope:"group",cycleId,state,...money,...v,
      settlementCompletedAt:done?.completedAt.toISOString()??null,
      settlementCompletionOrigin:done?.origin??null,
      readyForManualReview:state==="locked"&&
        asMoney(money.outstandingMinor)===0n&&v.unresolvedDisputes===0&&
        v.pendingCashRequests===0&&v.uncompletedInvoices===0&&
        v.currentProposals===0,
      financialEngineEnabled:(await readEngineAccess(c,groupId)).financialEngineEnabled} satisfies CycleReconciliation;
  });
}
export async function listCycleAudit(groupId:string,cycleId:string,actorId:string,
 page:number,forExport=false){
  if(!Number.isSafeInteger(page)||page<1||page>100000)
    throw fail(400,"Trang lịch sử không hợp lệ.");
  return withRead(groupId,cycleId,actorId,async c=>{
    const total=await c.query<{n:number}>(`SELECT count(*)::int AS n
      FROM (${auditUnion}) events`,[groupId,cycleId,actorId]);
    const count=total.rows[0]?.n??0;
    if(forExport&&count>MAX_EXPORT)throw fail(409,"Lịch sử vượt 20.000 sự kiện. Cần xuất theo phạm vi nhỏ hơn.");
    const limit=forExport?MAX_EXPORT:50,offset=forExport?0:(page-1)*50;
    const items=await c.query<{id:string;kind:string;eventType:string;
      actorId:string|null;at:Date;subjectId:string;description:string}>(`
      SELECT * FROM (${auditUnion}) events
      ORDER BY at DESC,id DESC LIMIT $4 OFFSET $5`,
      [groupId,cycleId,actorId,limit,offset]);
    return {items:items.rows.map(v=>({...v,at:v.at.toISOString()})),
      page,total:count,totalPages:Math.max(1,Math.ceil(count/50)),
      financialEngineEnabled:(await readEngineAccess(c,groupId)).financialEngineEnabled};
  });
}
export async function exportCycleCsv(groupId:string,cycleId:string,actorId:string,
 kind:"ledger"|"audit"):Promise<string>{
  if(kind==="audit"){
    const history=await listCycleAudit(groupId,cycleId,actorId,1,true);
    return csv(["Thời điểm","Loại","Sự kiện","Người thực hiện",
      "Mã chứng từ","Mã nguồn","Diễn giải"],history.items.map(e=>
      [e.at,e.kind,e.eventType,e.actorId??"Hệ thống",e.id,e.subjectId,e.description]));
  }
  return withRead(groupId,cycleId,actorId,async(c,state,canManage)=>{
    if(!canManage)throw fail(403,"Chỉ người quản lý kỳ được xuất công nợ toàn nhóm.");
    if(state!=="locked")throw fail(409,"Chỉ xuất nghĩa vụ của kỳ đã khóa.");
    const totals=await summary(c,groupId,cycleId);
    if(totals.sourceCount>MAX_EXPORT)throw fail(409,
      "Kỳ có trên 20.000 nghĩa vụ; không được xuất thiếu dữ liệu.");
    const rows=await c.query<{id:string;invoice:string;date:string;
      debtor:string;creditor:string;original:string;cash:string;
      noncash:string;pending:string;remaining:string;available:string;
      late:boolean}>(`SELECT so.obligation_id::text AS id,
      e.title AS invoice,e.occurred_on::text AS date,
      so.debtor_id AS debtor,so.creditor_id AS creditor,
      b.original_minor::text AS original,
      b.confirmed_cash_minor::text AS cash,
      b.confirmed_setoff_minor::text AS noncash,
      b.pending_cash_minor::text AS pending,
      b.outstanding_minor::text AS remaining,
      b.available_minor::text AS available,
      (adj.id IS NOT NULL) AS late
      FROM group_settlement_cycle_snapshot_obligations so
      JOIN expenses e ON e.id=so.expense_id AND e.group_id=so.group_id
      JOIN bn005_obligation_balances b ON b.obligation_id=so.obligation_id
      LEFT JOIN group_settlement_cycle_adjustments adj
        ON adj.expense_id=so.expense_id AND adj.target_cycle_id=so.cycle_id
      WHERE so.group_id=$1 AND so.cycle_id=$2
      ORDER BY e.occurred_on,so.obligation_id`,[groupId,cycleId]);
    return csv(["Mã nghĩa vụ","Hóa đơn gốc","Ngày phát sinh","Người nợ",
      "Người nhận","Nợ gốc (VND)","Tiền đã xác nhận (VND)",
      "Bù trừ phi tiền mặt (VND)","Tiền đang chờ (VND)",
      "Nợ còn lại (VND)","Khả dụng (VND)","Hóa đơn nhập muộn"],
      rows.rows.map(v=>[v.id,v.invoice,v.date,v.debtor,v.creditor,
        v.original,v.cash,v.noncash,v.pending,v.remaining,
        v.available,v.late?"Có":"Không"]));
  });
}
/** RFC4180 CSV with spreadsheet-formula neutralization for user text. */
export function csv(headers:string[],rows:(string|number|null)[][]){
  const escape=(v:string|number|null)=>{
    const raw=String(v??"");
    const safe=/^[\s\u0000-\u001f]*[=+@-]/u.test(raw)?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  return "\uFEFF"+[headers,...rows].map(r=>r.map(escape).join(",")).join("\r\n")+"\r\n";
}

/** Read-only completion diagnostics for the complete sealed cycle, not a UI page. */
export type CycleProgressPair={debtorId:string;creditorId:string;debtor:string;creditor:string;
  blocked:number;outstanding:string;pending:string;available:string};
export type ManagedCyclePair={lowId:string;highId:string;lowName:string;highName:string;
  lowOwesHigh:string;highOwesLow:string;cashPaid:string;setoffAllocated:string;
  pendingCash:string;pendingCount:number;blocked:number};
export type CyclePendingDetail={id:string;kind:"cash"|"bilateral";debtor:string;creditor:string;
  waitingFor:string;waitingForMe:boolean;amount:string};
export type CycleMemberProgress={id:string;name:string;blocked:boolean;pending:boolean;proposal:boolean;dispute:boolean};
export type CycleProgress={canViewGroupProgress:boolean;ready:boolean;hasSnapshot:boolean;completed:boolean;
  totalObligations:number;blockedObligations:number;missingBalances:number;
  outstanding:string;pendingAmount:string;pendingOneWay:string;pendingBilateral:string;available:string;
  totalInvoices:number;completedInvoices:number;disputes:number;proposals:number;
  pendingRequests:number;pendingCycleRepayments:number;personalDone:boolean;
  personalOwes:string;personalReceives:string;personalPendingAmount:string;personalPendingCount:number;personalWaitingForMe:number;
  pairs:CycleProgressPair[];pendingDetails:CyclePendingDetail[];managedPairs:ManagedCyclePair[];memberProgress:CycleMemberProgress[]};
export async function readCycleProgress(groupId:string,cycleId:string,actorId:string,allowAdminProgress=false):Promise<CycleProgress>{
  return withRead(groupId,cycleId,actorId,async(c,state)=>{
    if(state!=="locked")throw fail(409,"Chỉ xem tiến độ kỳ đã chốt.");
    const result=await c.query<CycleProgress>(`WITH visibility AS (
  SELECT (EXISTS(SELECT 1 FROM groups g WHERE g.id=$1 AND g.owner_id=$3)
    OR EXISTS(SELECT 1 FROM group_settlement_manager_grants gr WHERE gr.group_id=$1 AND gr.user_id=$3 AND gr.revoked_at IS NULL)
    OR ($4::boolean AND EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=$1
      AND m.user_id=$3 AND m.status='active' AND m.role='admin'))) AS allowed
), balances AS (
  SELECT src.debtor_id,src.creditor_id,b.obligation_id,
    b.original_minor,b.outstanding_minor,b.pending_cash_minor,b.available_minor,b.confirmed_cash_minor,b.confirmed_setoff_minor,
    (b.obligation_id IS NULL OR b.outstanding_minor<>0 OR b.pending_cash_minor<>0
      OR b.available_minor<>0 OR b.original_minor<>b.confirmed_cash_minor+b.confirmed_setoff_minor) AS blocked
  FROM group_settlement_cycle_snapshot_obligations src
  LEFT JOIN bn005_obligation_balances b ON b.obligation_id=src.obligation_id
  WHERE src.group_id=$1 AND src.cycle_id=$2
), invoices AS (
  SELECT e.completed_at,e.deleted_at
  FROM group_settlement_cycle_snapshot_expenses src
  JOIN expenses e ON e.id=src.expense_id AND e.group_id=src.group_id
  WHERE src.group_id=$1 AND src.cycle_id=$2
), proposals AS (
  SELECT p.party_low,p.party_high
  FROM group_settlement_bilateral_heads h
  JOIN group_settlement_bilateral_proposals p ON p.id=h.current_proposal_id
  WHERE h.group_id=$1 AND h.cycle_id=$2
    AND p.created_at>now()-interval '72 hours'
    AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_applications app WHERE app.proposal_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_decision_events ev
      WHERE ev.proposal_id=p.id AND ev.event_type IN ('reject','revoke','invalidated','expired'))
), disputes AS (
  SELECT d.reporter_id,d.counterparty_id
  FROM sc009_dispute_states d
  WHERE d.group_id=$1 AND d.cycle_id=$2 AND d.status IN ('open','awaiting_reporter')
), pending AS (
  ${pendingCashProjection}
), pairs AS (
  SELECT debtor_id,creditor_id,count(*) FILTER (WHERE blocked)::int AS blocked,
    coalesce(sum(outstanding_minor),0)::text AS outstanding,
    coalesce(sum(pending_cash_minor),0)::text AS pending,
    coalesce(sum(available_minor),0)::text AS available
  FROM balances GROUP BY debtor_id,creditor_id
  HAVING bool_or(blocked)
), managed_pairs AS (
  SELECT least(debtor_id COLLATE "C",creditor_id COLLATE "C") AS low_id,
    greatest(debtor_id COLLATE "C",creditor_id COLLATE "C") AS high_id,
    coalesce(sum(outstanding_minor) FILTER(WHERE debtor_id COLLATE "C"<creditor_id COLLATE "C"),0)::text AS forward,
    coalesce(sum(outstanding_minor) FILTER(WHERE debtor_id COLLATE "C">creditor_id COLLATE "C"),0)::text AS reverse,
    coalesce(sum(confirmed_cash_minor),0)::text AS cash_paid,
    coalesce(sum(confirmed_setoff_minor),0)::text AS setoff_allocated,
    count(*) FILTER(WHERE blocked)::int AS blocked
  FROM balances GROUP BY 1,2
), pending_pairs AS (
  SELECT least(debtor_id COLLATE "C",creditor_id COLLATE "C") AS low_id,
    greatest(debtor_id COLLATE "C",creditor_id COLLATE "C") AS high_id,
    sum(amount::numeric)::text AS amount,count(*)::int AS n
  FROM pending GROUP BY 1,2
), participants AS (
  SELECT debtor_id AS id FROM balances UNION SELECT creditor_id FROM balances
  UNION SELECT debtor_id FROM pending UNION SELECT creditor_id FROM pending
  UNION SELECT party_low FROM proposals UNION SELECT party_high FROM proposals
  UNION SELECT reporter_id FROM disputes UNION SELECT counterparty_id FROM disputes
), member_work AS (
  SELECT p.id,
    EXISTS(SELECT 1 FROM balances b WHERE b.blocked AND p.id IN(b.debtor_id,b.creditor_id)) AS blocked,
    EXISTS(SELECT 1 FROM pending r WHERE p.id IN(r.debtor_id,r.creditor_id)) AS pending,
    EXISTS(SELECT 1 FROM proposals r WHERE p.id IN(r.party_low,r.party_high)) AS proposal,
    EXISTS(SELECT 1 FROM disputes r WHERE p.id IN(r.reporter_id,r.counterparty_id)) AS dispute
  FROM participants p WHERE (SELECT allowed FROM visibility)
)
SELECT
  (SELECT allowed FROM visibility) AS "canViewGroupProgress",
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'name',coalesce(u.name,'Thành viên cũ'),
    'blocked',w.blocked,'pending',w.pending,'proposal',w.proposal,'dispute',w.dispute)
    ORDER BY u.name,w.id) FROM member_work w LEFT JOIN "user" u ON u.id=w.id),'[]'::jsonb) AS "memberProgress",
  sc031_cycle_ready($1,$2) AS ready,
  EXISTS(SELECT 1 FROM group_settlement_cycle_snapshots WHERE group_id=$1 AND cycle_id=$2) AS "hasSnapshot",
  EXISTS(SELECT 1 FROM group_settlement_cycle_completions WHERE group_id=$1 AND cycle_id=$2) AS completed,
  (SELECT count(*)::int FROM balances) AS "totalObligations",
  (SELECT count(*)::int FROM balances WHERE blocked) AS "blockedObligations",
  (SELECT count(*)::int FROM balances WHERE obligation_id IS NULL) AS "missingBalances",
  (SELECT coalesce(sum(outstanding_minor),0)::text FROM balances) AS outstanding,
  (SELECT coalesce(sum(amount::numeric),0)::text FROM pending) AS "pendingAmount",
  (SELECT coalesce(sum(amount::numeric),0)::text FROM pending WHERE kind='cash') AS "pendingOneWay",
  (SELECT coalesce(sum(amount::numeric),0)::text FROM pending WHERE kind='bilateral') AS "pendingBilateral",
  (SELECT coalesce(sum(available_minor),0)::text FROM balances) AS available,
  (SELECT count(*)::int FROM invoices) AS "totalInvoices",
  (SELECT count(*)::int FROM invoices WHERE completed_at IS NOT NULL AND deleted_at IS NULL) AS "completedInvoices",
  (SELECT count(*)::int FROM disputes) AS disputes,
  (SELECT count(*)::int FROM proposals) AS proposals,
  (SELECT count(*)::int FROM pending) AS "pendingRequests",
  (SELECT count(*)::int FROM group_settlement_cycle_repayments cr
    JOIN settlements s ON s.id=cr.settlement_id
    WHERE cr.group_id=$1 AND cr.cycle_id=$2 AND s.status='pending') AS "pendingCycleRepayments",
  (SELECT coalesce(sum(outstanding_minor),0)::text FROM balances WHERE debtor_id=$3) AS "personalOwes",
  (SELECT coalesce(sum(outstanding_minor),0)::text FROM balances WHERE creditor_id=$3) AS "personalReceives",
  (SELECT coalesce(sum(amount::numeric),0)::text FROM pending WHERE $3 IN(debtor_id,creditor_id)) AS "personalPendingAmount",
  (SELECT count(*)::int FROM pending WHERE $3 IN(debtor_id,creditor_id)) AS "personalPendingCount",
  (SELECT count(*)::int FROM pending WHERE $3 IN(debtor_id,creditor_id) AND initiated_by<>$3) AS "personalWaitingForMe",
  NOT EXISTS(SELECT 1 FROM balances WHERE blocked AND $3 IN (debtor_id,creditor_id))
    AND NOT EXISTS(SELECT 1 FROM pending WHERE $3 IN (debtor_id,creditor_id))
    AND NOT EXISTS(SELECT 1 FROM proposals WHERE $3 IN (party_low,party_high))
    AND NOT EXISTS(SELECT 1 FROM disputes WHERE $3 IN (reporter_id,counterparty_id)) AS "personalDone",
  coalesce((SELECT jsonb_agg(jsonb_build_object('debtorId',p.debtor_id,'creditorId',p.creditor_id,
    'debtor',coalesce(du.name,'Thành viên'),'creditor',coalesce(cu.name,'Thành viên'),
    'blocked',p.blocked,'outstanding',p.outstanding,'pending',p.pending,'available',p.available)
    ORDER BY du.name,cu.name,p.debtor_id,p.creditor_id)
    FROM pairs p LEFT JOIN "user" du ON du.id=p.debtor_id LEFT JOIN "user" cu ON cu.id=p.creditor_id
    WHERE $3 IN (p.debtor_id,p.creditor_id)
      OR (SELECT allowed FROM visibility)),'[]'::jsonb) AS pairs,
  coalesce((SELECT jsonb_agg(jsonb_build_object(
    'lowId',m.low_id,'highId',m.high_id,'lowName',coalesce(lu.name,'Thành viên'),'highName',coalesce(hu.name,'Thành viên'),
    'lowOwesHigh',m.forward,'highOwesLow',m.reverse,'cashPaid',m.cash_paid,'setoffAllocated',m.setoff_allocated,
    'blocked',m.blocked,'pendingCash',coalesce(pp.amount,'0'),'pendingCount',coalesce(pp.n,0)) ORDER BY m.blocked DESC,lu.name,hu.name,m.low_id,m.high_id)
    FROM managed_pairs m LEFT JOIN pending_pairs pp USING(low_id,high_id)
    LEFT JOIN "user" lu ON lu.id=m.low_id LEFT JOIN "user" hu ON hu.id=m.high_id
    WHERE (SELECT allowed FROM visibility)
  ),'[]'::jsonb) AS "managedPairs",
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,
    'debtor',coalesce(du.name,'Thành viên'),'creditor',coalesce(cu.name,'Thành viên'),
    'waitingFor',coalesce(wu.name,'Thành viên'),'amount',p.amount,
    'waitingForMe',CASE WHEN p.initiated_by=p.debtor_id THEN p.creditor_id=$3 ELSE p.debtor_id=$3 END)
    ORDER BY du.name,cu.name,p.id)
    FROM pending p LEFT JOIN "user" du ON du.id=p.debtor_id LEFT JOIN "user" cu ON cu.id=p.creditor_id
    LEFT JOIN "user" wu ON wu.id=CASE WHEN p.initiated_by=p.debtor_id THEN p.creditor_id ELSE p.debtor_id END
    WHERE $3 IN (p.debtor_id,p.creditor_id)
      OR (SELECT allowed FROM visibility)
  ),'[]'::jsonb) AS "pendingDetails"`,[groupId,cycleId,actorId,allowAdminProgress]);
    return result.rows[0];
  });
}
