import {NextResponse} from "next/server";
import {withAuthenticatedApi} from "@/lib/security/api-guards";
import {settlementError} from "@/lib/settlement-cycles/http";
import {settleAutomaticZeroPairs} from "@/lib/settlement-cycles/automatic-zero";
type Context={params:Promise<{groupId:string;cycleId:string}>};
// POST only: opening a period explicitly invokes an authenticated system
// reconciliation; GET/SSR/prefetch never mutate the financial ledger.
export const POST=withAuthenticatedApi<Context>(async(_request,{params},user)=>{
  try{
    const {groupId,cycleId}=await params;
    const result=await settleAutomaticZeroPairs(groupId,cycleId,user.id);
    return NextResponse.json(result,{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return settlementError(error);}
});
