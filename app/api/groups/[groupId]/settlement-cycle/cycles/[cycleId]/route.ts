import {revalidatePath} from "next/cache";
import {NextResponse} from "next/server";
import {withAuthenticatedApi} from "@/lib/security/api-guards";
import {settlementBody,settlementError} from "@/lib/settlement-cycles/http";
import {
  updateManualSettlementCycle,cancelManualSettlementCycle,
} from "@/lib/settlement-cycles/lifecycle";

type Context={params:Promise<{groupId:string;cycleId:string}>};

// Only MANUAL periods in OPEN/REVIEW can be edited. LOCKED never can.
export const PATCH=withAuthenticatedApi<Context>(async(request,{params},user)=>{
  try{
    const {groupId,cycleId}=await params;
    const body=await settlementBody(request,[
      "expectedVersion","expectedDraftRevision","startDate","endDate",
    ]);
    const cycle=await updateManualSettlementCycle(groupId,cycleId,user.id,{
      expectedVersion:body.expectedVersion as number,
      expectedDraftRevision:body.expectedDraftRevision as number,
      startDate:body.startDate as string,endDate:body.endDate as string,
    });
    revalidatePath(`/groups/${groupId}/manage`);
    revalidatePath(`/groups/${groupId}/cycles`);
    return NextResponse.json({cycle},{headers:{"Cache-Control":"private, no-store"}});
  }catch(cause){return settlementError(cause);}
});

// "Delete" is a soft, append-only audited cancellation for OPEN/REVIEW.
// Scheduled tombstones persist; LOCKED and any financial evidence are protected.
export const DELETE=withAuthenticatedApi<Context>(async(request,{params},user)=>{
  try{
    const {groupId,cycleId}=await params;
    const body=await settlementBody(request,["expectedVersion","expectedDraftRevision"]);
    const result=await cancelManualSettlementCycle(groupId,cycleId,user.id,{
      expectedVersion:body.expectedVersion as number,
      expectedDraftRevision:body.expectedDraftRevision as number,
    });
    revalidatePath(`/groups/${groupId}/manage`);
    revalidatePath(`/groups/${groupId}/cycles`);
    return NextResponse.json(result,{headers:{"Cache-Control":"private, no-store"}});
  }catch(cause){return settlementError(cause);}
});
