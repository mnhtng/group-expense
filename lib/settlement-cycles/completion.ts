import "server-only";
import type {PoolClient} from "pg";
import {autoCompleteEligibleExpenses} from "@/lib/expenses/service";

/** Append-only cycle completion is separate from the immutable LOCKED
 * snapshot (state/version 3). Calls require an EXISTING authorized transaction
 * holding the group's FOR UPDATE lock. Never open a second transaction here.
 *
 * sc031_cycle_ready verifies EVERY original obligation and completion blocker.
 * Concurrent money writers serialize on the same group row. ON CONFLICT
 * ensures idempotent exactly-once recognition and audit history.
 */
export async function recordEligibleCycleCompletions(
  client:PoolClient,groupId:string,cycleIds:string[],triggeredBy:string,
):Promise<string[]>{
  const ids=[...new Set(cycleIds)].sort();
  if(ids.length===0)return [];
  // Reconcile the whole sealed invoice set, including payer-only expenses
  // that never produce a settlement event. Validate item/share/ledger proof
  // before treating an absent obligation as a genuine zero-debt invoice.
  const eligible=await client.query<{id:string}>(`
    SELECT DISTINCT e.id
    FROM group_settlement_cycle_snapshot_expenses src
    JOIN group_settlement_cycles c ON c.id=src.cycle_id AND c.group_id=src.group_id
    JOIN group_settlement_cycle_snapshots manifest ON manifest.cycle_id=c.id AND manifest.group_id=c.group_id
    JOIN expenses e ON e.id=src.expense_id AND e.group_id=src.group_id
    WHERE src.group_id=$1 AND src.cycle_id=ANY($2::uuid[])
      AND c.state='locked' AND c.cancelled_at IS NULL
      AND e.deleted_at IS NULL AND e.completed_at IS NULL
      AND e.version=src.expense_version AND e.total_minor=src.total_minor
      AND NOT EXISTS(SELECT 1 FROM group_settlement_cycle_completions co WHERE co.cycle_id=c.id)
      AND EXISTS(SELECT 1 FROM expense_items i WHERE i.expense_id=e.id AND i.group_id=e.group_id)
      AND e.total_minor=(SELECT sum(i.amount_minor) FROM expense_items i WHERE i.expense_id=e.id AND i.group_id=e.group_id)
      AND NOT EXISTS(
        SELECT 1 FROM expense_items i WHERE i.expense_id=e.id AND i.group_id=e.group_id
        AND (i.amount_minor<>i.quantity::numeric*i.unit_price_minor OR
          i.amount_minor IS DISTINCT FROM (SELECT sum(s.amount_minor) FROM expense_item_shares s
            WHERE s.item_id=i.id AND s.group_id=e.group_id))
      )
      AND NOT EXISTS(
        SELECT 1 FROM (
          SELECT s.user_id AS debtor,sum(s.amount_minor) AS amount
          FROM expense_items i JOIN expense_item_shares s ON s.item_id=i.id AND s.group_id=i.group_id
          WHERE i.expense_id=e.id AND i.group_id=e.group_id AND s.user_id<>e.payer_id AND s.amount_minor>0
          GROUP BY s.user_id
        ) expected
        FULL JOIN (
          SELECT o.debtor_id AS debtor,sum(o.amount_minor) AS amount
          FROM obligations o WHERE o.expense_id=e.id AND o.group_id=e.group_id AND o.voided_at IS NULL
          GROUP BY o.debtor_id
        ) actual USING(debtor)
        WHERE expected.amount IS DISTINCT FROM actual.amount
      )
      AND NOT EXISTS(
        SELECT 1 FROM obligations o
        LEFT JOIN bn005_obligation_balances b ON b.obligation_id=o.id
        LEFT JOIN group_settlement_cycle_snapshot_obligations so ON so.obligation_id=o.id
          AND so.group_id=src.group_id AND so.cycle_id=src.cycle_id
        WHERE o.expense_id=e.id AND o.group_id=e.group_id AND o.voided_at IS NULL
          AND (so.obligation_id IS NULL OR o.creditor_id<>e.payer_id OR o.expense_version<>src.expense_version
            OR b.obligation_id IS NULL OR b.outstanding_minor<>0 OR b.pending_cash_minor<>0
            OR b.available_minor<>0 OR b.original_minor<>b.confirmed_cash_minor+b.confirmed_setoff_minor)
      )
      AND NOT EXISTS(
        SELECT 1 FROM group_settlement_cycle_snapshot_obligations so
        LEFT JOIN obligations o ON o.id=so.obligation_id AND o.group_id=so.group_id
        WHERE so.cycle_id=src.cycle_id AND so.group_id=src.group_id AND so.expense_id=e.id
          AND (o.id IS NULL OR o.voided_at IS NOT NULL OR o.expense_id<>e.id)
      )
      AND NOT EXISTS(
        SELECT 1 FROM sc009_dispute_states d WHERE d.group_id=src.group_id AND d.cycle_id=src.cycle_id
          AND d.status IN ('open','awaiting_reporter')
      )
    ORDER BY e.id
  `,[groupId,ids]);
  await autoCompleteEligibleExpenses(client,groupId,eligible.rows.map(r=>r.id),triggeredBy);
  const saved=await client.query<{cycleId:string}>(`
    INSERT INTO group_settlement_cycle_completions
      (cycle_id,group_id,origin,triggered_by)
    SELECT c.id,c.group_id,'automatic',$3
    FROM group_settlement_cycles c
    WHERE c.group_id=$1 AND c.id=ANY($2::uuid[])
      AND c.state='locked' AND c.cancelled_at IS NULL
      AND sc031_cycle_ready(c.group_id,c.id)
    ORDER BY c.id
    ON CONFLICT(cycle_id) DO NOTHING
    RETURNING cycle_id AS "cycleId"
  `,[groupId,ids,triggeredBy]);
  return saved.rows.map(r=>r.cycleId);
}

/** Used only after a confirmed settlement that changed original invoices.
 * Avoid a broad group scan and never finalize unrelated historic periods.
 */
export async function completeCyclesTouchedByExpenses(
  client:PoolClient,groupId:string,expenseIds:string[],triggeredBy:string,
):Promise<string[]>{
  const ids=[...new Set(expenseIds)].sort();
  if(ids.length===0)return [];
  const cycles=await client.query<{cycleId:string}>(`
    SELECT DISTINCT src.cycle_id AS "cycleId"
    FROM group_settlement_cycle_snapshot_expenses src
    JOIN group_settlement_cycles c
      ON c.group_id=src.group_id AND c.id=src.cycle_id
    WHERE src.group_id=$1 AND src.expense_id=ANY($2::uuid[])
      AND c.state='locked' AND c.cancelled_at IS NULL
    ORDER BY src.cycle_id
  `,[groupId,ids]);
  return recordEligibleCycleCompletions(
    client,groupId,cycles.rows.map(r=>r.cycleId),triggeredBy);
}
