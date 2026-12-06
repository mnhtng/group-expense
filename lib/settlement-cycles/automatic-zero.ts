import "server-only";
import {randomUUID} from "node:crypto";
import type {PoolClient} from "pg";
import {SettlementError} from "@/lib/settlements/service";
import {activeGroup,cycle,computed,createBilateralProposal,transact} from "@/lib/settlement-cycles/proposals";
import {readEngineAccess} from "@/lib/settlement-cycles/engine";
import {applyBilateralNoncash} from "@/lib/settlement-cycles/applications";
import {recordEligibleCycleCompletions} from "@/lib/settlement-cycles/completion";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** No cash, no fabricated approvals, no mutation of the original snapshot.
 * Both entry points use the same group lock as all financial writers.
 * Exclude unresolved disputes and pending nonzero payments. Never override
 * a prior manual refusal. Ledger uniqueness and DB triggers enforce replay safety.
 */
export async function settleAutomaticZeroPairs(groupId:string,cycleId:string,actorId:string,externalClient?:PoolClient){
  if(!UUID.test(groupId)||!UUID.test(cycleId))
    throw new SettlementError(400,"Mã nhóm hoặc kỳ không hợp lệ.");
  const work=async(client:PoolClient)=>{
    await activeGroup(client,groupId,actorId,true);
    const access=await readEngineAccess(client,groupId,true);
    const c=await cycle(client,groupId,cycleId,true);
    if(!access.financialEngineEnabled)return {applied:0,completed:false,enabled:false,invoicesCompleted:0};
    const done=await client.query("SELECT 1 FROM group_settlement_cycle_completions WHERE group_id=$1 AND cycle_id=$2",[groupId,cycleId]);
    if(done.rowCount)return {applied:0,completed:true,enabled:true,invoicesCompleted:0};
    const countCompleted=async()=>Number((await client.query<{count:number}>(`SELECT count(*)::int AS count FROM group_settlement_cycle_snapshot_expenses src JOIN expenses e ON e.id=src.expense_id AND e.group_id=src.group_id WHERE src.group_id=$1 AND src.cycle_id=$2 AND e.completed_at IS NOT NULL`,[groupId,cycleId])).rows[0].count);
    const before=await countCompleted();
    if(!access.bilateralEnabled){
      await recordEligibleCycleCompletions(client,groupId,[cycleId],actorId);
      const final=await client.query("SELECT 1 FROM group_settlement_cycle_completions WHERE group_id=$1 AND cycle_id=$2",[groupId,cycleId]);
      return {applied:0,completed:Boolean(final.rowCount),enabled:true,invoicesCompleted:(await countCompleted())-before};
    }
    const candidates=await client.query<{low:string;high:string;version:number}>(`
      WITH amounts AS (
        SELECT least(src.debtor_id COLLATE "C",src.creditor_id COLLATE "C") AS low,
          greatest(src.debtor_id COLLATE "C",src.creditor_id COLLATE "C") AS high,
          sum(b.available_minor) FILTER(WHERE src.debtor_id COLLATE "C"<src.creditor_id COLLATE "C") AS forward,
          sum(b.available_minor) FILTER(WHERE src.debtor_id COLLATE "C">src.creditor_id COLLATE "C") AS reverse,
          bool_or(b.obligation_id IS NULL OR b.pending_cash_minor<>0 OR b.confirmed_setoff_minor<>0
            OR b.available_minor<0 OR o.voided_at IS NOT NULL OR e.deleted_at IS NOT NULL) AS blocked
        FROM group_settlement_cycle_snapshot_obligations src
        LEFT JOIN bn005_obligation_balances b ON b.obligation_id=src.obligation_id
        JOIN obligations o ON o.id=src.obligation_id AND o.group_id=src.group_id
        JOIN expenses e ON e.id=src.expense_id AND e.group_id=src.group_id
        WHERE src.group_id=$1 AND src.cycle_id=$2
        GROUP BY 1,2
      )
      SELECT x.low,x.high,coalesce(h.version,0)::int AS version
      FROM amounts x
      LEFT JOIN group_settlement_bilateral_heads h ON h.group_id=$1 AND h.cycle_id=$2
        AND h.party_low=x.low AND h.party_high=x.high
      WHERE x.forward=x.reverse AND x.forward>0 AND NOT x.blocked
        AND (SELECT count(*) FROM group_members m WHERE m.group_id=$1 AND m.status='active'
          AND m.user_id IN(x.low,x.high))=2
        AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_applications a
          WHERE a.group_id=$1 AND a.cycle_id=$2 AND a.party_low=x.low AND a.party_high=x.high)
        AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_cash_intents ci
          WHERE ci.group_id=$1 AND ci.cycle_id=$2 AND ci.party_low=x.low AND ci.party_high=x.high AND ci.status='pending' AND ci.amount_minor<>0)
        AND NOT EXISTS(SELECT 1 FROM sc009_dispute_states d
          WHERE d.group_id=$1 AND d.cycle_id=$2 AND d.status IN ('open','awaiting_reporter')
            AND ((d.reporter_id=x.low AND d.counterparty_id=x.high) OR (d.reporter_id=x.high AND d.counterparty_id=x.low)))
        AND NOT EXISTS(SELECT 1 FROM group_settlement_bilateral_decision_events ev
          WHERE ev.proposal_id=h.current_proposal_id AND ev.event_type IN ('reject','revoke'))
      ORDER BY x.low,x.high`,[groupId,cycleId]);
    let applied=0;
    for(const pair of candidates.rows){
      await client.query("SAVEPOINT sc033_pair");
      try{
        const live=await computed(client,groupId,cycleId,c,pair.low,pair.high,true);
        if(!live.calculation.hasOffset||BigInt(live.calculation.offsetMinor)<=0n||
           live.sources.some(s=>BigInt(s.pendingCashMinor)!==0n||BigInt(s.availableAfterMinor)!==0n)){
          await client.query("RELEASE SAVEPOINT sc033_pair");
          continue;
        }
        const saved=await createBilateralProposal(groupId,cycleId,actorId,{
          partyAId:pair.low,partyBId:pair.high,expectedVersion:pair.version,
          expectedFingerprint:live.fingerprint,requestKey:randomUUID(),flowOrigin:"automatic_zero",
        },client);
        await applyBilateralNoncash(groupId,cycleId,saved.proposal.id,actorId,{
          expectedVersion:saved.proposal.version,expectedFingerprint:saved.proposal.sourceFingerprint,
          requestKey:randomUUID(),
        },client);
        await client.query("RELEASE SAVEPOINT sc033_pair");
        applied++;
      }catch(error){
        await client.query("ROLLBACK TO SAVEPOINT sc033_pair");
        await client.query("RELEASE SAVEPOINT sc033_pair");
        // A stale/blocked pair must not prevent the other independent pairs.
        if(!(error instanceof SettlementError&&error.statusCode===409))throw error;
        console.warn("Automatic zero setoff skipped an ineligible pair");
      }
    }
    await recordEligibleCycleCompletions(client,groupId,[cycleId],actorId);
    const final=await client.query("SELECT 1 FROM group_settlement_cycle_completions WHERE group_id=$1 AND cycle_id=$2",[groupId,cycleId]);
    return {applied,completed:Boolean(final.rowCount),enabled:true,invoicesCompleted:(await countCompleted())-before};
  };
  return externalClient?work(externalClient):transact(work);
}
