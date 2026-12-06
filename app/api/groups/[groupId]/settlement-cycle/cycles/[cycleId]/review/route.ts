import {revalidatePath} from "next/cache";
import {NextResponse} from "next/server";
import {withAuthenticatedApi} from "@/lib/security/api-guards";
import {settlementBody,settlementError} from "@/lib/settlement-cycles/http";
import {submitSettlementCycleReview} from "@/lib/settlement-cycles/lifecycle";

type Context={params:Promise<{groupId:string;cycleId:string}>};
export const POST=withAuthenticatedApi<Context>(async(request,{params},user)=>{
  try {
    const {groupId,cycleId}=await params;
    const body=await settlementBody(request,["expectedVersion"],["expectedDraftRevision"]);
    const cycle=await submitSettlementCycleReview(
        groupId,cycleId,user.id,body.expectedVersion as number,
        body.expectedDraftRevision===undefined?0:body.expectedDraftRevision as number);
    revalidatePath(`/groups/${groupId}/manage`);
    revalidatePath(`/groups/${groupId}/cycles`);
    return NextResponse.json({cycle},{headers:{"Cache-Control":"private, no-store"}});
  }catch(cause){return settlementError(cause);}
});
