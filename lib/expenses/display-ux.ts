/** Display only; no payment or netting inference. */
type Share={userId:string;amountMinor:string};
export function personalExpenseShare(items:readonly {shares:readonly Share[]}[],actorId:string){
  return items.reduce((sum,item)=>sum+item.shares.reduce((n,s)=>s.userId===actorId?n+BigInt(s.amountMinor):n,0n),0n).toString();
}
export function groupPersonalDebtSummary(rows:readonly {groupId:string;direction:"pay"|"receive";amountMinor:string}[]){
  const result=new Map<string,{pay:bigint;receive:bigint}>();
  for(const row of rows){
    const value=result.get(row.groupId)??{pay:0n,receive:0n};
    value[row.direction]+=BigInt(row.amountMinor);
    result.set(row.groupId,value);
  }
  return result;
}
