import {test} from "node:test";
import assert from "node:assert/strict";
import {summarizeBilateralPreview,pairHeadline} from "../lib/settlement-cycles/finance-ux.ts";
function summary(a,b,paid="0",pending="0"){
 const aa=BigInt(a),bb=BigInt(b),off=aa<bb?aa:bb;
 return summarizeBilateralPreview({current:null,calculation:{offsetMinor:String(off),aOwesB:{debtorId:"A",creditorId:"B",availableBeforeMinor:a,availableAfterMinor:String(aa-off),pendingReservedMinor:"0"},bOwesA:{debtorId:"B",creditorId:"A",availableBeforeMinor:b,availableAfterMinor:String(bb-off),pendingReservedMinor:"0"}},cashStatus:{paidMinor:paid,remainingMinor:String(aa+bb+BigInt(pending)),pendingMinor:pending,lowToHighRemainingMinor:String(aa+BigInt(pending)),highToLowRemainingMinor:b}});
}
const opts={pendingIntent:false,pendingRequests:false,enabled:true,writable:true,stale:false};
test("pairwise net headline uses exact residual and viewer direction",()=>{
 const s=summary("168667","23333");
 assert.equal(pairHeadline(s,"A",opts).amount,"145334");
 assert.equal(pairHeadline(s,"A",opts).label,"Bạn cần trả");
 assert.equal(pairHeadline(s,"B",opts).label,"Bạn cần nhận");
 assert.equal(pairHeadline(s,"A",{...opts,enabled:false}).label,"Dự kiến trả");
});
test("pending has priority, including zero intent",()=>{
 const s=summary("50000","0");
 assert.equal(pairHeadline(s,"A",{...opts,pendingIntent:true,intentAmount:"0"}).label,"Chờ xác nhận");
 assert.equal(pairHeadline(s,"A",{...opts,pendingRequests:true}).amount,null);
 assert.equal(pairHeadline(summary("0","0","0","20000"),"A",opts).label,"Chờ xác nhận");
});
test("zero net is not completed until noncash is applied; cash history is not setoff",()=>{
 assert.equal(pairHeadline(summary("50000","50000"),"A",opts).label,"Dự kiến không cần chuyển tiền");
 assert.equal(pairHeadline(summary("0","0"),"A",opts).label,"Không cần chuyển tiền");
 assert.equal(pairHeadline(summary("0","0","145334"),"A",opts).amount,"145334");
});
test("one direction is still visible and stale previews are qualified",()=>{
 const s=summary("50000","0");
 assert.equal(pairHeadline(s,"B",opts).amount,"50000");
 assert.equal(pairHeadline(s,"A",{...opts,stale:true}).label,"Dự kiến trả");
});
