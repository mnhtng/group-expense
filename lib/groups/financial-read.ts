import "server-only";
import {pool} from "@/lib/db/pool";

/** Ordinary members can see their own debts and payment history.
 * Owner/admin can inspect the entire group, not confirm for other people.
 * Delegated cycle-manager grants remain limited to the cycle read models.
 * Never use a client-provided scope as authorization.
 */
export async function getGroupFinancialReadAccess(groupId:string,actorId:string):
  Promise<{canViewAll:boolean}|null>{
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(groupId))return null;
  const r=await pool.query<{canViewAll:boolean}>(`
    SELECT (m.role IN ('owner','admin')) AS "canViewAll"
    FROM group_members m JOIN groups g ON g.id=m.group_id
    WHERE m.group_id=$1 AND m.user_id=$2 AND m.status='active' AND g.archived_at IS NULL
  `,[groupId,actorId]);
  return r.rows[0]??null;
}
