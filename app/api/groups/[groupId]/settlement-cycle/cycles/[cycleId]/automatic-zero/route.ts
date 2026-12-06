import {revalidatePath} from "next/cache";
import {NextResponse} from "next/server";
import {withAuthenticatedApi} from "@/lib/security/api-guards";
import {settlementError} from "@/lib/settlement-cycles/http";
import {SettlementError} from "@/lib/settlements/service";
import {settleAutomaticZeroPairs} from "@/lib/settlement-cycles/automatic-zero";
type Context={params:Promise<{groupId:string;cycleId:string}>};
// POST only: opening a period explicitly invokes an authenticated system
// reconciliation; GET/SSR/prefetch never mutate the financial ledger.
export const POST=withAuthenticatedApi<Context>(async(request,{params},user)=>{
  try{
    if(request.headers.get("origin")!==new URL(request.url).origin)
      return NextResponse.json({error:"Nguồn yêu cầu không hợp lệ."},{status:403});
    const {groupId,cycleId}=await params;
    const result=await settleAutomaticZeroPairs(groupId,cycleId,user.id);
    if(result.applied>0||result.completed||("invoicesCompleted" in result&&typeof result.invoicesCompleted==="number"&&result.invoicesCompleted>0)){
      revalidatePath(`/groups/${groupId}/cycles/${cycleId}`);
      revalidatePath(`/groups/${groupId}/cycles`);
    }
    return NextResponse.json(result,{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){
    if(error instanceof SettlementError)return NextResponse.json({error:error.message},{status:error.statusCode,headers:{"Cache-Control":"private, no-store"}});
    return settlementError(error);
  }
});
