import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {summarizeBilateralPreview,cashActionCopy} from "../lib/settlement-cycles/finance-ux.ts";
const path="components/groups/settlement-cycle-finance-panel.tsx";
const view=readFileSync(path,"utf8");
function pair(a,b,aBefore,bBefore,pendingA="0",pendingB="0",hasDoc=false){
  const offset=BigInt(aBefore)<BigInt(bBefore)?BigInt(aBefore):BigInt(bBefore);
  return {current:hasDoc?{id:"proposal"}:null,
    cashStatus:{
      paidMinor:"0",
      remainingMinor:(BigInt(aBefore)+BigInt(bBefore)+BigInt(pendingA)+BigInt(pendingB)).toString(),
      pendingMinor:(BigInt(pendingA)+BigInt(pendingB)).toString(),
      lowToHighRemainingMinor:(BigInt(aBefore)+BigInt(pendingA)).toString(),
      highToLowRemainingMinor:(BigInt(bBefore)+BigInt(pendingB)).toString(),
    },
    calculation:{offsetMinor:offset.toString(),
      aOwesB:{debtorId:a,creditorId:b,availableBeforeMinor:aBefore,
        availableAfterMinor:(BigInt(aBefore)-offset).toString(),pendingReservedMinor:pendingA},
      bOwesA:{debtorId:b,creditorId:a,availableBeforeMinor:bBefore,
        availableAfterMinor:(BigInt(bBefore)-offset).toString(),pendingReservedMinor:pendingB}}};
}
test("pair preview shows 168667 vs 23333 -> 145334 residual without floating point",()=>{
  const x=summarizeBilateralPreview(pair("Dang","Tung","168667","23333"));
  assert.equal(x.offsetMinor,"23333");
  assert.equal(x.afterAMinor,"145334");
  assert.equal(x.afterBMinor,"0");
  assert.equal(x.residualMinor,"145334");
  assert.equal(x.debtorId,"Dang");
  assert.equal(x.creditorId,"Tung");
  assert.equal(x.show,true);
});
test("second pair is also discoverable, independent of selected default member",()=>{
  const a=summarizeBilateralPreview(pair("Tung","Dang","23333","168667"));
  const b=summarizeBilateralPreview(pair("Tung","Hien","120000","43666"));
  assert.equal(a.offsetMinor,"23333");
  assert.equal(b.offsetMinor,"43666");
  assert.equal(b.residualMinor,"76334");
  assert.equal(b.debtorId,"Tung");
});
test("pending cash is not counted as paid or made available for setoff",()=>{
  const x=summarizeBilateralPreview(pair("A","B","0","30000","100000","0"));
  assert.equal(x.offsetMinor,"0");
  assert.equal(x.pendingMinor,"100000");
  assert.equal(x.residualMinor,"30000");
  assert.equal(x.show,true);
});
test("one-direction debt is visible but never creates a fictitious noncash offset",()=>{
  for(const [a,b] of [["0","50000"],["50000","0"]]){
    const p=summarizeBilateralPreview(pair("A","B",a,b));
    assert.equal(p.show,true);
    assert.equal(p.oneWay,true);
    assert.equal(p.canOffset,false);
    assert.equal(p.offsetMinor,"0");
    assert.equal(p.residualMinor,"50000");
  }
  assert.equal(summarizeBilateralPreview(pair("A","B","0","0")).show,false);
  assert.equal(summarizeBilateralPreview(pair("A","B","0","0","0","0",true)).show,true);
});
test("equal reciprocal debt requires a real noncash offset even though net cash is zero",()=>{
  const p=summarizeBilateralPreview(pair("A","B","50000","50000"));
  assert.equal(p.show,true);
  assert.equal(p.canOffset,true);
  assert.equal(p.zeroNetOffset,true);
  assert.equal(p.offsetMinor,"50000");
  assert.equal(p.residualMinor,"0");
  assert.equal(p.pairSettled,false);
  assert.equal(p.hasCompletedSetoff,false);
  assert.equal(p.debtorId,null);
  assert.match(view,/Xác nhận bù trừ/);
  assert.match(view,/runOneWay\("start"\)/);
  assert.match(view,/runOneWay\("confirm",request.id\)/);
  assert.match(view,/!p.zeroNetOffset/);
});
test("applied noncash proof stays visible with zero newly available offset and no proposal head",()=>{
  const x=pair("Dang","Tung","145334","0");
  x.completedSetoff={amountMinor:"23333",appliedAt:"2026-11-21T10:00:00.000Z"};
  const result=summarizeBilateralPreview(x);
  assert.equal(result.canOffset,false);
  assert.equal(result.show,true,"completed pairs must remain on the list");
  assert.equal(result.hasCompletedSetoff,true);
  assert.equal(result.appliedSetoffMinor,"23333");
  assert.equal(result.residualMinor,"145334",
    "a completed setoff does not imply the residual cash debt was paid");
  assert.equal(result.cashPaidMinor,"0","noncash must never count as a cash payment");
  assert.equal(result.remainingDueMinor,"145334");
  assert.equal(result.pairSettled,false);
});
test("confirmed cash, not the noncash amount, becomes the main paid total",()=>{
  const x=pair("Dang","Tung","0","0");
  x.completedSetoff={amountMinor:"23333",appliedAt:"2026-11-21T10:00:00.000Z"};
  x.cashStatus={paidMinor:"145334",remainingMinor:"0",pendingMinor:"0",
    lowToHighRemainingMinor:"0",highToLowRemainingMinor:"0"};
  const y=summarizeBilateralPreview(x);
  assert.equal(y.appliedSetoffMinor,"23333");
  assert.equal(y.cashPaidMinor,"145334");
  assert.equal(y.pairSettled,true);
  assert.equal(y.remainingDueMinor,"0");
});
test("initiated but unconfirmed money stays pending, never appears as paid",()=>{
  const x=pair("Dang","Tung","0","0");
  x.completedSetoff={amountMinor:"23333",appliedAt:"2026-11-21T10:00:00.000Z"};
  x.cashStatus={paidMinor:"0",remainingMinor:"145334",pendingMinor:"145334",
    lowToHighRemainingMinor:"145334",highToLowRemainingMinor:"0"};
  const y=summarizeBilateralPreview(x);
  assert.equal(y.cashPaidMinor,"0");
  assert.equal(y.pairSettled,false);
  assert.equal(y.remainingDebtorId,"Dang");
  assert.equal(y.remainingCreditorId,"Tung");
  assert.equal(y.confirmedCashPendingMinor,"145334");
});
test("all obligations covered by setoff alone means no money was transferred",()=>{
  const x=pair("Dang","Tung","0","0");
  x.completedSetoff={amountMinor:"23333",appliedAt:"2026-11-21T10:00:00.000Z"};
  const y=summarizeBilateralPreview(x);
  assert.equal(y.pairSettled,true);
  assert.equal(y.cashPaidMinor,"0");
});
test("a proposal alone is not a completed noncash payment",()=>{
  const pending=summarizeBilateralPreview(pair("A","B","30000","20000","0","0",true));
  assert.equal(pending.hasCompletedSetoff,false);
  assert.equal(pending.appliedSetoffMinor,null);
  assert.equal(pending.canOffset,true);
});
test("cash wording reflects authenticated debtor or creditor regardless of obligation count",()=>{
  assert.equal(cashActionCopy("A","B","A").label,"Báo đã chuyển tiền");
  assert.equal(cashActionCopy("A","B","B").label,"Báo đã nhận tiền");
  assert.throws(()=>cashActionCopy("A","B","C"));
});
test("finance UI discovers all counterparts, stays actor-scoped, and preserves safety",()=>{
  assert.match(view,/function BilateralPairList/);
  assert.match(view,/counterparts\.map|counterparts\[cursor\+\+\]/);
  assert.match(view,/partyAId:me,partyBId:member\.id/);
  assert.match(view,/summarizeBilateralPreview/);
  assert.match(view,/pendingMinor/);
  assert.match(view,/BilateralPairList/);
  assert.match(view,/Cấn trừ/);
  assert.match(view,/residualMinor/);
  assert.match(view,/\/settlements/);
  assert.match(view,/cashActionCopy/);
  assert.match(view,/const financeReady=financialEngineEnabled&&requestedEnabled/);
  assert.match(view,/disabled=\{!enabled\|\|loading\|\|refreshing\|\|loadedKey!==readKey\|\|Boolean\(sending\)\}/);
  assert.doesNotMatch(view,/<details|window\.confirm|financialEngineEnabled\s*=\s*true/i);
});
