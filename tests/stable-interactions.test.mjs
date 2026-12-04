import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

function sourceFiles(folder) {
  return readdirSync(folder,{withFileTypes:true}).flatMap(entry=>{
    const absolute=path.join(folder,entry.name);
    return entry.isDirectory()?sourceFiles(absolute):
      /\.(tsx|jsx)$/.test(entry.name)?[absolute]:[];
  });
}
test("native read-only disclosures never wrap live application controls",()=>{
  for(const file of [...sourceFiles("app"),...sourceFiles("components")]){
    const text=readFileSync(file,"utf8")
      .replace(/\/\*[\s\S]*?\*\//g,"")
      .replace(/^\s*\/\/.*$/gm,"");
    for(const block of text.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details>/gi)){
      assert.doesNotMatch(block[1],/<(?:button|input|select|textarea|form|[A-Z][A-Za-z]+)\b/,"Live controls need persistent state: "+file);
    }
    assert.doesNotMatch(text,/\bwindow\.confirm\s*\(/,
      "Use a persistent inline confirmation, not a browser modal: "+file);
  }
});
test("group management uses stable client actions, not Server Action forms",()=>{
  const s=readFileSync("app/(app)/groups/[groupId]/manage/page.tsx","utf8");
  assert.match(s,/<GroupRenameForm/);
  assert.match(s,/<GroupArchiveForm/);
  assert.match(s,/<GroupInviteForm/);
  assert.match(s,/<GroupRenameForm/);
  assert.match(s,/<GroupArchiveForm/);
  assert.doesNotMatch(s,/action=\{(?:renameGroupAction|archiveGroupAction)\}/);
});
test("notification polling merges newer rows instead of resetting paginated cards",()=>{
  const s=readFileSync("components/notifications/notification-unread-provider.tsx","utf8");
  assert.match(s,/mergeNotificationFeed\(previous,data\.notifications/);
  assert.match(s,/loadedOlder\.current/);
});

test("create group and invite acceptance do not rely on redirecting server actions",()=>{
  const home=readFileSync("app/(app)/groups/new/page.tsx","utf8");
  const invite=readFileSync("app/invite/[token]/page.tsx","utf8");
  assert.match(home,/<CreateGroupForm/);
  assert.match(invite,/<AcceptInviteForm/);
  assert.doesNotMatch(home,/action=\\{createGroupAction\\}/);
  assert.doesNotMatch(invite,/action=\\{acceptInviteAction\\}/);
});
