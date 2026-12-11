import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {groupDebtsByPerson,debtHref,debtPageNumber} from "../lib/debts/people-ux.ts";
const row=(extra={})=>({direction:"pay",counterpartyId:"B",counterpartyName:"Tùng",groupId:"G1",groupName:"Nhà",amountMinor:"100000",pendingMinor:"20000",availableMinor:"80000",obligationCount:1,...extra});
test("UX-04 combines exact VND amounts for the same person across groups, not directions",()=>{
  const rows=[row(),row({groupId:"G2",groupName:"Ăn",amountMinor:"9007199254740993",pendingMinor:"1",availableMinor:"9007199254740992",obligationCount:551}),row({direction:"receive",amountMinor:"50000",pendingMinor:"0",availableMinor:"50000"}),row({counterpartyId:"C"})];
  const result=groupDebtsByPerson(rows,"pay");
  assert.equal(result.length,2);
  const b=result.find(x=>x.id==="B");
  assert.equal(b.amountMinor,"9007199254840993");
  assert.equal(b.pendingMinor,"20001");
  assert.equal(b.availableMinor,"9007199254820992");
  assert.equal(b.obligationCount,552);assert.equal(b.groups.length,2);
  assert.equal(groupDebtsByPerson(rows,"receive")[0].amountMinor,"50000");
});
test("same name does not merge different people; zero balance is omitted",()=>{
  const rows=[row(),row({counterpartyId:"C"}),row({counterpartyId:"D",amountMinor:"0",pendingMinor:"0",availableMinor:"0"})];
  assert.deepEqual(groupDebtsByPerson(rows,"pay").map(x=>x.id),["B","C"]);
});
test("navigation safely encodes opaque user IDs and rejects invalid pages",()=>{
  assert.equal(debtHref("/debts",{tab:"pay",person:"a&b+c",page:2}),"/debts?tab=pay&person=a%26b%2Bc&page=2");
  for(const n of [undefined,["2"],"0","-1","1.5","1e3","100001"])assert.equal(debtPageNumber(n),1);
  assert.equal(debtPageNumber("12"),12);
});
test("summaries use uncapped live SQL while details paginate 50 rows with scoped authorization",()=>{
  const s=readFileSync("lib/debts/service.ts","utf8");
  const personal=s.slice(s.indexOf("export async function listPersonalDebts"),s.indexOf("export async function listPersonalDebtItems"));
  const group=s.slice(s.indexOf("export async function listGroupDebtPairs"),s.indexOf("export async function listDebtPairPage"));
  const detail=s.slice(s.indexOf("export async function listDebtPairPage"));
  assert.doesNotMatch(personal+group,/LIMIT\s+\d+/i);
  assert.match(personal,/bal\.outstanding_minor>0/);
  assert.match(group,/m\.role IN \('owner','admin'\)/);
  assert.match(detail,/o\.debtor_id=\$2 AND o\.creditor_id=\$3/);
  assert.match(detail,/\$4::uuid IS NOT NULL AND m\.role IN \('owner','admin'\)/);
  assert.match(detail,/LIMIT 51 OFFSET \$5/);
  assert.match(detail,/slice\(0,50\)/);
});
test("history is personal even for admin and filtered before pagination",()=>{
  const s=readFileSync("lib/settlements/service.ts","utf8").split("export async function listPersonalSettlementPage")[1];
  assert.match(s,/s\.debtor_id=\$1 OR s\.creditor_id=\$1/);
  assert.match(s,/\$3=s\.debtor_id AND s\.creditor_id=\$1/);
  assert.match(s,/LIMIT 51 OFFSET \$6/);
  assert.doesNotMatch(s,/INSERT INTO|UPDATE settlements|DELETE FROM/);
});
test("person-scoped payment retains real-party checks and separate group actions",()=>{
  const p=readFileSync("app/(app)/groups/[groupId]/settlements/new/page.tsx","utf8");
  const ui=readFileSync("components/debts/debt-people-list.tsx","utf8");
  assert.match(p,/!\[debtor,creditor\]\.includes\(user\.id\)/);
  assert.match(p,/listDebtPairPage\(user\.id,debtor,creditor,groupId,page\)/);
  assert.match(ui,/groups\.filter/);
  assert.match(ui,/g\.groupId\+"\/settlements\/new/);
});
