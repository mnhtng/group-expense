import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "@/lib/db/pool";
import { createExpenseObligations, voidExpenseObligations } from "@/lib/debts/ledger";
import { prepareExpense, ExpenseValidationError, type ExpenseInput, type PreparedExpense } from "@/lib/expenses/domain";
import { optionalNote } from "@/lib/notes";
import { canModifyExpense } from "@/lib/expenses/permissions";

export class ExpenseAccessError extends Error {
  constructor(public readonly status: 403 | 404 | 409, message: string) {
    super(message);
    this.name = "ExpenseAccessError";
  }
}

export type ExpenseSummary = {
  id: string; title: string; totalMinor: string; occurredOn: string;
  payerId: string; payerName: string; version: number; itemCount: number;
  createdBy: string; creatorName: string;
  recurringRuleId: string | null; recurringPeriod: string | null;
  completedAt: string | null; completedBy: string | null;
  debtorCount: number; invalidCount: number;
  dueMinor: string; confirmedMinor: string; confirmedCashMinor: string;
  confirmedSetoffMinor: string; pendingMinor: string; remainingMinor: string;
};
export type ExpenseListFilter = "active" | "completed" | "all";
type ExpenseItem = {
  id: string; name: string; quantity: number; unitPriceMinor: string;
  amountMinor: string; shares: { userId: string; userName: string; amountMinor: string }[];
};
export type ExpenseDetail = ExpenseSummary & {
  groupId: string; notes: string; completionNote: string | null;
  completionOrigin: "manual" | "automatic" | null;
  items: ExpenseItem[];
};


/** Shared, read-only rollup. All amounts are PostgreSQL bigint/numeric -> text.
 * Pending settlements are NOT paid. A bill is ready only when remaining is 0.
 * Zero-obligation bills can be finalized by their creator without a payment.
 */
const expensePaymentProgress = `
 LEFT JOIN LATERAL (
   SELECT count(*)::int AS "debtorCount",
     count(*) FILTER(WHERE b.outstanding_minor<0 OR b.available_minor<0)::int AS "invalidCount",
     COALESCE(sum(o.amount_minor),0)::text AS "dueMinor",
     COALESCE(sum(b.confirmed_cash_minor+b.confirmed_setoff_minor),0)::text AS "confirmedMinor",
     COALESCE(sum(b.confirmed_cash_minor),0)::text AS "confirmedCashMinor",
     COALESCE(sum(b.confirmed_setoff_minor),0)::text AS "confirmedSetoffMinor",
     COALESCE(sum(b.pending_cash_minor),0)::text AS "pendingMinor",
     COALESCE(sum(b.outstanding_minor),0)::text AS "remainingMinor"
   FROM obligations o
   JOIN bn005_obligation_balances b ON b.obligation_id=o.id
   WHERE o.expense_id=e.id AND o.voided_at IS NULL
 ) progress ON true
`;

function completionReady(summary: { remainingMinor: string; pendingMinor: string; invalidCount:number }): boolean {
  return summary.invalidCount===0 && BigInt(summary.remainingMinor) === 0n &&
    BigInt(summary.pendingMinor) === 0n;
}

async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function lockGroupMembers(client: PoolClient, groupId: string, actorId: string) {
  // Serialize with group archival / membership mutations using the group row lock.
  const group = await client.query(
    "SELECT id FROM groups WHERE id = $1 AND archived_at IS NULL FOR UPDATE",
    [groupId],
  );
  if (!group.rowCount) throw new ExpenseAccessError(404, "Không tìm thấy nhóm.");
  const members = await client.query<{ user_id: string; role: string }>(
    "SELECT user_id, role FROM group_members WHERE group_id = $1 AND status='active'",
    [groupId],
  );
  const role = members.rows.find(m => m.user_id === actorId)?.role;
  if (!role) throw new ExpenseAccessError(404, "Không tìm thấy nhóm.");
  return { members: members.rows.map(m => m.user_id), role };
}


async function assertNoActiveSettlements(client: PoolClient, expenseId: string) {
  const current=await client.query(
    `SELECT 1 FROM obligations o JOIN settlement_allocations a ON a.obligation_id=o.id
     JOIN settlements s ON s.id=a.settlement_id
     WHERE o.expense_id=$1 AND s.status IN ('pending','confirmed') LIMIT 1`,
    [expenseId],
  );
  if(current.rowCount) throw new ExpenseAccessError(409,
    "Hóa đơn có thanh toán đang chờ hoặc đã xác nhận; cần điều chỉnh bằng nghiệp vụ riêng.");
}

/** An invoice sourced by a LOCKED snapshot cannot have its historical
 * costs/date/shares edited. Completion remains creator-only after confirmed cash.
 * Database triggers in migration 014 enforce the same rule for SQL bypasses.
 */
async function assertExpenseNotFrozen(client: PoolClient, expenseId: string) {
  const frozen=await client.query(
    `SELECT 1 FROM group_settlement_cycle_snapshot_expenses se
     JOIN group_settlement_cycles c ON c.id=se.cycle_id
     WHERE se.expense_id=$1 AND c.state='locked'
     UNION ALL SELECT 1 FROM group_settlement_cycle_adjustments adj
     WHERE adj.expense_id=$1
     LIMIT 1`,[expenseId],
  );
  if(frozen.rowCount)throw new ExpenseAccessError(409,
    "Hóa đơn thuộc kỳ đã khóa. Không thể sửa hoặc xóa; cần ghi điều chỉnh ở kỳ sau.");
}

async function writeItems(client: PoolClient, groupId: string, expenseId: string, prepared: PreparedExpense) {
  for (const [position, item] of prepared.items.entries()) {
    const itemId = randomUUID();
    await client.query(
      `INSERT INTO expense_items
       (id, expense_id, group_id, position, name, quantity, unit_price_minor, amount_minor)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [itemId, expenseId, groupId, position, item.name, item.quantity, item.unitPriceMinor, item.amountMinor],
    );
    for (const share of item.shares) {
      await client.query(
        `INSERT INTO expense_item_shares(item_id, group_id, user_id, amount_minor)
         VALUES ($1,$2,$3,$4)`,
        [itemId, groupId, share.userId, share.amountMinor],
      );
    }
  }
}

async function recordEvent(client: PoolClient, groupId: string, expenseId: string,
  actorId: string, operation: "created" | "updated" | "deleted", version: number, snapshot: unknown) {
  await client.query(
    `INSERT INTO expense_events
     (id, group_id, expense_id, actor_id, operation, version, snapshot)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [randomUUID(), groupId, expenseId, actorId, operation, version, JSON.stringify(snapshot)],
  );
}

/**
 * Used by manual expense creation and the recurring schedule worker.
 * Caller MUST be inside a transaction holding the group's row lock and
 * MUST authorize the creator. The same itemization/ledger path is reused.
 */
export async function createExpenseInTransaction(
  client:PoolClient, groupId:string, creatorId:string,
  prepared:PreparedExpense, auditMetadata?:Record<string,string>,
) {
  const id=randomUUID();
  await client.query(
    `INSERT INTO expenses
     (id, group_id, payer_id, created_by, title, notes, occurred_on, total_minor)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id,groupId,prepared.payerId,creatorId,prepared.title,prepared.notes,
      prepared.occurredOn,prepared.totalMinor],
  );
  await writeItems(client,groupId,id,prepared);
  await createExpenseObligations(client,id,1);
  await recordEvent(client,groupId,id,creatorId,"created",1,{
    ...prepared,...(auditMetadata??{}),
  });
  return {id,version:1};
}

export async function createExpense(groupId: string, actorId: string, data: ExpenseInput, requestKey?:string) {
  if(requestKey!==undefined&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestKey))
    throw new ExpenseValidationError("Mã yêu cầu tạo khoản chi không hợp lệ.");
  const requestHash=requestKey?createHash("sha256").update(JSON.stringify(data)).digest("hex"):undefined;
  return withTransaction(async client => {
    const { members }=await lockGroupMembers(client,groupId,actorId);
    // Group lock serializes retries with the original create transaction.
    // The append-only create event is the durable proof, even after edits.
    if(requestKey){
      const prior=await client.query<{id:string;version:number;hash:string}>(
        `SELECT expense_id AS id,version,snapshot->>'createRequestHash' AS hash
         FROM expense_events WHERE group_id=$1 AND actor_id=$2 AND operation='created'
           AND snapshot->>'createRequestKey'=$3 LIMIT 1`,[groupId,actorId,requestKey]);
      if(prior.rows[0]){
        if(prior.rows[0].hash!==requestHash)throw new ExpenseAccessError(409,"Mã yêu cầu đã được dùng cho nội dung khác.");
        return {id:prior.rows[0].id,version:prior.rows[0].version};
      }
    }
    const prepared=prepareExpense(data,members);
    return createExpenseInTransaction(client,groupId,actorId,prepared,
      requestKey&&requestHash?{createRequestKey:requestKey,createRequestHash:requestHash}:undefined);
  });
}

export async function updateExpense(groupId: string, expenseId: string, actorId: string,
  expectedVersion: number, data: ExpenseInput) {
  return withTransaction(async client => {
    const { members } = await lockGroupMembers(client, groupId, actorId);
    const current = await client.query<{ version: number; created_by: string; completed_at: string | null }>(
      `SELECT version, created_by, completed_at FROM expenses
       WHERE id = $1 AND group_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [expenseId, groupId],
    );
    const expense = current.rows[0];
    if (!expense) throw new ExpenseAccessError(404, "Không tìm thấy hóa đơn.");
    if (!canModifyExpense(expense.created_by, actorId)) {
      throw new ExpenseAccessError(403, "Bạn không có quyền sửa hóa đơn.");
    }
    if (expense.completed_at) throw new ExpenseAccessError(409, "Hóa đơn đã hoàn thành, không thể sửa.");
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion !== expense.version) {
      throw new ExpenseAccessError(409, "Hóa đơn đã được cập nhật; tải lại trước khi sửa.");
    }
    await assertExpenseNotFrozen(client, expenseId);
    await assertNoActiveSettlements(client, expenseId);
    const prepared = prepareExpense(data, members);
    const version = expense.version + 1;
    await client.query(
      `UPDATE expenses SET payer_id=$3, title=$4, notes=$5, occurred_on=$6,
       total_minor=$7, version=$8, updated_at=now()
       WHERE id=$1 AND group_id=$2`,
      [expenseId, groupId, prepared.payerId, prepared.title, prepared.notes,
        prepared.occurredOn, prepared.totalMinor, version],
    );
    // Preserve immutable obligation/source history before replacing mutable item IDs.
    await voidExpenseObligations(client, expenseId);
    await client.query("DELETE FROM expense_items WHERE expense_id=$1 AND group_id=$2", [expenseId, groupId]);
    await writeItems(client, groupId, expenseId, prepared);
    await createExpenseObligations(client, expenseId, version);
    await recordEvent(client, groupId, expenseId, actorId, "updated", version, prepared);
    return { id: expenseId, version };
  });
}

export async function deleteExpense(groupId: string, expenseId: string, actorId: string, expectedVersion: number, rawNote?: string) {
  const note=optionalNote(rawNote);
  return withTransaction(async client => {
    await lockGroupMembers(client, groupId, actorId);
    const current = await client.query<{ version: number; created_by: string; completed_at: string | null }>(
      `SELECT version, created_by, completed_at FROM expenses
       WHERE id=$1 AND group_id=$2 AND deleted_at IS NULL FOR UPDATE`,
      [expenseId, groupId],
    );
    const expense = current.rows[0];
    if (!expense) throw new ExpenseAccessError(404, "Không tìm thấy hóa đơn.");
    if (!canModifyExpense(expense.created_by, actorId)) {
      throw new ExpenseAccessError(403, "Bạn không có quyền xóa hóa đơn.");
    }
    if (expense.completed_at) throw new ExpenseAccessError(409, "Hóa đơn đã hoàn thành, không thể xóa.");
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion !== expense.version) {
      throw new ExpenseAccessError(409, "Hóa đơn đã thay đổi; tải lại trước khi xóa.");
    }
    await assertExpenseNotFrozen(client, expenseId);
    await assertNoActiveSettlements(client, expenseId);
    const version = expense.version + 1;
    await client.query(
      "UPDATE expenses SET deleted_at=now(), updated_at=now(), version=$3 WHERE id=$1 AND group_id=$2",
      [expenseId, groupId, version],
    );
    await voidExpenseObligations(client, expenseId);
    await recordEvent(client, groupId, expenseId, actorId, "deleted", version, { previousVersion: expense.version, note });
    return { id: expenseId, version };
  });
}

const groupMemberGate = `EXISTS(
  SELECT 1 FROM group_members gm JOIN groups gg ON gg.id=gm.group_id
  WHERE gm.group_id=e.group_id AND gm.user_id=$2 AND gm.status='active' AND gg.archived_at IS NULL
)`;


/** Counts include all invoices, not only the 100 shown in a given filter. */
export async function countExpenseStatuses(groupId: string, actorId: string) {
  const result = await pool.query<{
    active: number; completed: number;
  }>(
    `SELECT
       count(*) FILTER (WHERE e.completed_at IS NULL)::int AS active,
       count(*) FILTER (WHERE e.completed_at IS NOT NULL)::int AS completed
     FROM expenses e
     WHERE e.group_id=$1 AND e.deleted_at IS NULL AND ${groupMemberGate}`,
    [groupId,actorId],
  );
  return result.rows[0] ?? {active:0,completed:0};
}

export async function listExpenses(groupId: string, actorId: string,
  filter: ExpenseListFilter = "all", page=1): Promise<ExpenseSummary[]> {
  if(!Number.isSafeInteger(page)||page<1||page>100000)throw new ExpenseAccessError(404,"Trang không hợp lệ.");
  const gate = await pool.query(
    `SELECT 1 FROM group_members m JOIN groups g ON g.id=m.group_id
     WHERE m.group_id=$1 AND m.user_id=$2 AND m.status='active' AND g.archived_at IS NULL`,
    [groupId,actorId],
  );
  if (!gate.rowCount) throw new ExpenseAccessError(404, "Không tìm thấy nhóm.");
  const visibility = filter === "active" ? "AND e.completed_at IS NULL"
    : filter === "completed" ? "AND e.completed_at IS NOT NULL" : "";
  const result = await pool.query<ExpenseSummary>(
    `SELECT e.id, e.title, e.total_minor::text AS "totalMinor",
       e.occurred_on::text AS "occurredOn", e.payer_id AS "payerId",
       payer.name AS "payerName", e.created_by AS "createdBy",
       author.name AS "creatorName", e.version,
       recurrence.rule_id AS "recurringRuleId",recurrence.period::text AS "recurringPeriod",
       e.completed_at::text AS "completedAt", e.completed_by AS "completedBy",
       (SELECT count(*)::int FROM expense_items i WHERE i.expense_id=e.id) AS "itemCount",
       progress.*
     FROM expenses e
     JOIN "user" payer ON payer.id=e.payer_id
     JOIN "user" author ON author.id=e.created_by
     LEFT JOIN recurring_expense_occurrences recurrence ON recurrence.expense_id=e.id
     ${expensePaymentProgress}
     WHERE e.group_id=$1 AND e.deleted_at IS NULL AND ${groupMemberGate}
       ${visibility}
     ORDER BY
       CASE
         WHEN e.completed_at IS NULL AND
              (progress."remainingMinor")::numeric = 0 AND
              (progress."pendingMinor")::numeric = 0 AND progress."invalidCount"=0 AND e.created_by=$2 THEN 0
         WHEN e.completed_at IS NULL AND
              (progress."remainingMinor")::numeric = 0 AND
              (progress."pendingMinor")::numeric = 0 AND progress."invalidCount"=0 THEN 1
         ELSE 2
       END,
       CASE WHEN e.completed_at IS NOT NULL THEN e.completed_at ELSE NULL END DESC NULLS LAST,
       e.occurred_on DESC, e.created_at DESC, e.id DESC LIMIT 100 OFFSET $3`,
    [groupId, actorId,(page-1)*100],
  );
  return result.rows;
}

/**
 * Creator finalizes an invoice after all active obligations have been
 * confirmed. Settlement payments and creator approval are separate facts.
 * Locking the group first matches the existing settlement write lock order.
 */
export async function completeExpense(groupId: string, expenseId: string, actorId: string,
  expectedVersion: number, rawNote?: unknown) {
  let note: string | null;
  try { note=optionalNote(rawNote); }
  catch { throw new ExpenseValidationError("Ghi chú không hợp lệ hoặc vượt quá 1000 ký tự."); }
  return withTransaction(async client => {
    await lockGroupMembers(client,groupId,actorId);
    const result=await client.query<{
      id:string; version:number; createdBy:string; completedAt:string|null;
      remainingMinor:string; pendingMinor:string; debtorCount:number;invalidCount:number;
    }>(
      `SELECT e.id,e.version,e.created_by AS "createdBy",e.completed_at::text AS "completedAt",
              progress."remainingMinor",progress."pendingMinor",progress."debtorCount",progress."invalidCount"
       FROM expenses e ${expensePaymentProgress}
       WHERE e.id=$1 AND e.group_id=$2 AND e.deleted_at IS NULL FOR UPDATE OF e`,
      [expenseId,groupId],
    );
    const invoice=result.rows[0];
    if(!invoice)throw new ExpenseAccessError(404,"Không tìm thấy hóa đơn.");
    if(!canModifyExpense(invoice.createdBy,actorId))
      throw new ExpenseAccessError(403,"Chỉ người tạo hóa đơn được xác nhận hoàn thành.");
    if(invoice.completedAt)throw new ExpenseAccessError(409,"Hóa đơn này đã hoàn thành.");
    if(!Number.isSafeInteger(expectedVersion) || expectedVersion!==invoice.version)
      throw new ExpenseAccessError(409,"Hóa đơn đã thay đổi. Tải lại trước khi xác nhận.");
    if(!completionReady(invoice))
      throw new ExpenseAccessError(409,"Chưa thể hoàn thành: vẫn còn tiền chưa xác nhận thanh toán.");

    const version=invoice.version+1;
    await client.query(
      `UPDATE expenses SET completed_at=now(),completed_by=$3,
       version=$4,updated_at=now()
       WHERE id=$1 AND group_id=$2 AND completed_at IS NULL`,
      [expenseId,groupId,actorId,version],
    );
    await client.query(
      `INSERT INTO expense_completion_events
         (id,group_id,expense_id,actor_id,expense_version,note)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [randomUUID(),groupId,expenseId,actorId,version,note],
    );
    return {id:expenseId,version,completed:true};
  });
}

/**
 * Invoked ONLY from an already-authorized finance write holding the group lock.
 * Finalizes only source invoices touched by a CONFIRMED cash settlement or an
 * APPLIED noncash setoff, after reading the complete live obligation ledger.
 * The original creator remains the legacy invoice owner, but the completion
 * event is marked as AUTOMATIC and attributes its trigger to the actual actor.
 * Never claim the creator clicked the completion button.
 */
export async function autoCompleteEligibleExpenses(
  client: PoolClient, groupId: string, expenseIds: string[], triggeredBy: string,
): Promise<string[]> {
  const ids=[...new Set(expenseIds)].sort();
  if(!ids.length)return [];
  const result=await client.query<{
    id:string;version:number;createdBy:string;
    remainingMinor:string;pendingMinor:string;invalidCount:number;
  }>(
    `SELECT e.id,e.version,e.created_by AS "createdBy",
       progress."remainingMinor",progress."pendingMinor",progress."invalidCount"
       FROM expenses e ${expensePaymentProgress}
       WHERE e.group_id=$1 AND e.id=ANY($2::uuid[])
         AND e.deleted_at IS NULL AND e.completed_at IS NULL
       ORDER BY e.id FOR UPDATE OF e`,[groupId,ids],
  );
  const completed:string[]=[];
  for(const invoice of result.rows){
    if(!completionReady(invoice))continue;
    const updated=await client.query(
      `UPDATE expenses SET completed_at=now(),completed_by=created_by,
          version=version+1,updated_at=now()
        WHERE id=$1 AND group_id=$2 AND completed_at IS NULL
        RETURNING version`,[invoice.id,groupId]);
    if(!updated.rows[0])continue;
    await client.query(
      `INSERT INTO expense_completion_events
        (id,group_id,expense_id,actor_id,expense_version,note,origin,triggered_by)
       VALUES($1,$2,$3,NULL,$4,NULL,'automatic',$5)`,
      [randomUUID(),groupId,invoice.id,updated.rows[0].version,triggeredBy],
    );
    completed.push(invoice.id);
  }
  return completed;
}

export async function getExpense(groupId: string, expenseId: string, actorId: string): Promise<ExpenseDetail | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const head = await client.query<ExpenseDetail>(
      `SELECT e.id, e.group_id AS "groupId", e.title, coalesce(e.notes,'') AS notes,
       e.total_minor::text AS "totalMinor", e.occurred_on::text AS "occurredOn",
       e.payer_id AS "payerId", u.name AS "payerName",
       e.created_by AS "createdBy", author.name AS "creatorName",
       recurrence.rule_id AS "recurringRuleId",
       recurrence.period::text AS "recurringPeriod",
       e.completed_at::text AS "completedAt", e.completed_by AS "completedBy",
       e.version, (SELECT count(*)::int FROM expense_items WHERE expense_id=e.id) AS "itemCount",
       (SELECT ev.note FROM expense_completion_events ev
         WHERE ev.expense_id=e.id) AS "completionNote",
       (SELECT ev.origin FROM expense_completion_events ev
         WHERE ev.expense_id=e.id) AS "completionOrigin",
       progress.*
       FROM expenses e JOIN "user" u ON u.id=e.payer_id
       JOIN "user" author ON author.id=e.created_by
       LEFT JOIN recurring_expense_occurrences recurrence ON recurrence.expense_id=e.id
       ${expensePaymentProgress}
       WHERE e.group_id=$1 AND e.id=$3 AND e.deleted_at IS NULL AND ${groupMemberGate}`,
      [groupId, actorId, expenseId],
    );
    const detail = head.rows[0];
    if (!detail) { await client.query("COMMIT"); return null; }
    const items = await client.query<Omit<ExpenseItem,"shares">>(
      `SELECT id, name, quantity, unit_price_minor::text AS "unitPriceMinor",
       amount_minor::text AS "amountMinor" FROM expense_items
       WHERE expense_id=$1 ORDER BY position`,
      [expenseId],
    );
    const shares = await client.query<{ itemId: string; userId: string; userName: string; amountMinor: string }>(
      `SELECT s.item_id AS "itemId", s.user_id AS "userId", u.name AS "userName",
       s.amount_minor::text AS "amountMinor"
       FROM expense_item_shares s JOIN expense_items i ON i.id=s.item_id
       JOIN "user" u ON u.id=s.user_id WHERE i.expense_id=$1 ORDER BY s.user_id`,
      [expenseId],
    );
    const grouped = new Map<string, ExpenseItem["shares"]>();
    for (const share of shares.rows) {
      const current = grouped.get(share.itemId) ?? [];
      current.push({ userId: share.userId, userName: share.userName, amountMinor: share.amountMinor });
      grouped.set(share.itemId, current);
    }
    detail.items = items.rows.map(item => ({ ...item, shares: grouped.get(item.id) ?? [] }));
    await client.query("COMMIT");
    return detail;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Full group spending and the viewer's allocated share, not cash flow. */
export async function getGroupSpendingSummary(groupId:string,actorId:string){
  const r=await pool.query<{groupTotalMinor:string;personalShareMinor:string}>(`
    WITH visible AS (
      SELECT e.id,e.total_minor FROM expenses e JOIN groups g ON g.id=e.group_id
      WHERE e.group_id=$1 AND e.deleted_at IS NULL AND g.archived_at IS NULL
        AND EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=e.group_id
          AND m.user_id=$2 AND m.status='active')
    )
    SELECT (SELECT coalesce(sum(total_minor),0)::text FROM visible) AS "groupTotalMinor",
      (SELECT coalesce(sum(s.amount_minor),0)::text FROM visible v
        JOIN expense_items i ON i.expense_id=v.id
        JOIN expense_item_shares s ON s.item_id=i.id AND s.user_id=$2) AS "personalShareMinor"
  `,[groupId,actorId]);
  return r.rows[0]??{groupTotalMinor:"0",personalShareMinor:"0"};
}
