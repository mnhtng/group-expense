import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {summarizeMemberProgress} from "../lib/settlement-cycles/progress-ux.ts";
const member=(id,extra={})=>({id,name:id,blocked:false,pending:false,proposal:false,dispute:false,...extra});
test("member progress counts people, including pending zero-cash and unresolved disputes",()=>{
  const p=summarizeMemberProgress([member("A"),member("B",{pending:true}),member("C",{dispute:true}),member("D",{proposal:true}),member("E",{blocked:true}),member("F")],true);
  assert.equal(p.total,6);assert.equal(p.done,2);
  assert.deepEqual(p.finished.map(m=>m.id),["A","F"]);
  assert.equal(p.open[0].label,"Chờ xác nhận");
  assert.equal(p.open[1].label,"Trao đổi chưa xong");
  assert.equal(p.open[2].label,"Bù nợ chưa xong");
});
test("missing snapshot and empty participant set cannot imply cycle completion",()=>{
  assert.equal(summarizeMemberProgress([member("A")],false).done,0);
  assert.equal(summarizeMemberProgress([],true).total,0);
});
test("member projection is manager-gated, unpaginated and separate from closure",()=>{
  const s=readFileSync("lib/settlement-cycles/reconciliation.ts","utf8");
  const p=s.slice(s.indexOf("export async function readCycleProgress"));
  assert.match(p,/participants AS/);
  assert.match(p,/FROM participants p WHERE \(SELECT allowed FROM visibility\)/);
  assert.match(p,/AS "memberProgress"/);
  assert.match(p,/sc031_cycle_ready\(\$1,\$2\)/);
  const ui=readFileSync("components/groups/settlement-cycle-progress.tsx","utf8");
  assert.match(ui,/if\(!p\.canViewGroupProgress\)return <PersonalCycleStatus/);
  assert.match(ui,/Chi tiết đối soát/);
  assert.match(ui,/Tiến độ thành viên/);
});

test("group debt disclosure keeps React state and its read-only subtree mounted",()=>{
  const panel=readFileSync("components/groups/settlement-cycle-progress.tsx","utf8");
  const disclosure=readFileSync("components/groups/cycle-progress-disclosure.tsx","utf8");
  assert.match(panel,/<CycleProgressDisclosure label="Xem công nợ toàn nhóm"><ManagedCyclePairs/);
  assert.match(disclosure,/useState\(false\)/);
  assert.match(disclosure,/aria-expanded=\{open\}/);
  assert.match(disclosure,/aria-controls=\{contentId\}/);
  assert.match(disclosure,/hidden=\{!open\}/);
  assert.match(disclosure,/\{children\}/);
  assert.doesNotMatch(disclosure,/open\s*&&\s*\{children\}/);
});
