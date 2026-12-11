import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(path,"utf8");

test("document-wide horizontal overflow guard preserves vertical scrolling and zoom",()=>{
  const css=read("app/globals.css");
  assert.match(css,/html\s*\{\s*overflow-x: hidden;\s*overscroll-behavior-x: none;/);
  assert.match(css,/@supports \(overflow: clip\)\s*\{\s*html, body \{ overflow-x: clip; \}/);
  assert.match(css,/\.app-page\s*\{[\s\S]*?max-width: min\(100%, 42rem\);[\s\S]*?min-width: 0;[\s\S]*?overflow-wrap: anywhere;/);
  assert.match(css,/\.app-header\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css,/\.app-page :where\(input, select, textarea, fieldset\) \{ min-width: 0; \}/);
  assert.doesNotMatch(css,/overflow-y:\s*(hidden|clip)/);
  assert.doesNotMatch(read("app/layout.tsx"),/userScalable:\s*false|maximumScale:\s*1\b/);
});

test("group layouts wrap actions and long amounts instead of clipping them",()=>{
  const shared=read("components/ui/app-screen.tsx");
  const group=read("app/(app)/groups/[groupId]/page.tsx");
  assert.match(shared,/flex flex-wrap items-start justify-between/);
  assert.match(shared,/min-w-0 max-w-full">\{action\}/);
  // UX-05 removes the redundant heading; alignment is not the overflow invariant.
  assert.match(group,/<div className="flex flex-wrap items-center justify-end gap-3">\s*<ActionLink href=\{base\+"\/expenses\/new"\}/);
  assert.match(group,/<section aria-label="Chi tiêu của nhóm" className="grid grid-cols-2 gap-3 border-b pb-4">/);
  for(const field of ["personalShareMinor","groupTotalMinor"]){
    const line=group.split("\n").find(l=>l.includes("vnd(spending."+field+")"));
    assert.ok(line,field+" must be present");
    assert.ok(line.includes('className="min-w-0"'),field+" grid cell must shrink");
    assert.ok(line.includes("[overflow-wrap:anywhere]"),field+" long amounts must wrap");
  }
  assert.match(group,/min-w-0 max-w-\[48%\] \[overflow-wrap:anywhere\]/);
});
