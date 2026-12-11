/** Display rollups only. Direction and group boundaries are never netted. */
type Direction="pay"|"receive";
type GroupRow={direction:Direction;counterpartyId:string;counterpartyName:string;groupId:string;groupName:string;amountMinor:string;pendingMinor:string;availableMinor:string;obligationCount:number};
export type PersonDebtSummary={id:string;name:string;amountMinor:string;pendingMinor:string;availableMinor:string;obligationCount:number;groups:GroupRow[]};
export function groupDebtsByPerson(rows:readonly GroupRow[],direction:Direction):PersonDebtSummary[]{
  const people=new Map<string,PersonDebtSummary>();
  for(const row of rows){
    if(row.direction!==direction||BigInt(row.amountMinor)<=0n)continue;
    const value=people.get(row.counterpartyId)??{id:row.counterpartyId,name:row.counterpartyName,amountMinor:"0",pendingMinor:"0",availableMinor:"0",obligationCount:0,groups:[]};
    value.amountMinor=(BigInt(value.amountMinor)+BigInt(row.amountMinor)).toString();
    value.pendingMinor=(BigInt(value.pendingMinor)+BigInt(row.pendingMinor)).toString();
    value.availableMinor=(BigInt(value.availableMinor)+BigInt(row.availableMinor)).toString();
    value.obligationCount+=row.obligationCount;value.groups.push(row);
    people.set(value.id,value);
  }
  return [...people.values()].sort((a,b)=>a.name.localeCompare(b.name,"vi")||a.id.localeCompare(b.id));
}
export function debtPageNumber(raw:unknown){
  if(typeof raw!=="string"||!/^\d{1,6}$/.test(raw))return 1;
  const n=Number(raw);return n>=1&&n<=100000?n:1;
}
export function debtHref(base:string,params:Record<string,string|number|undefined>){
  const q=new URLSearchParams();
  for(const [key,value] of Object.entries(params))if(value!==undefined)q.set(key,String(value));
  return base+(q.size?"?"+q.toString():"");
}
