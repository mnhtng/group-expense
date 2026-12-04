import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");

test("unresolved expense create replays the exact original key and body; a changed payload cannot silently submit",()=>{
  const form=read("components/expenses/expense-form.tsx");
  assert.match(form,/if\(prior&&prior.hash!==hash\)\{[\s\S]*?setUncertain\(true\);[\s\S]*?return;/);
  assert.match(form,/body:prior.body,signal:AbortSignal.timeout/);
  assert.match(form,/"Idempotency-Key":prior.key/);
  assert.match(form,/finally\s*\{\s*setSaving\(false\);submitting.current=false;/);
  assert.match(form,/if\(committedId\)return/);
});
test("notification list and unread count come from the same guarded request",()=>{
  const provider=read("components/notifications/notification-unread-provider.tsx");
  const inbox=read("components/notifications/notification-inbox.tsx");
  assert.match(provider,/version!==generation.current/);
  assert.match(provider,/active.current\?\.abort\(\);generation.current\+\+/);
  assert.match(provider,/setUnread\(data.unreadCount/);
  assert.match(provider,/mergeNotificationFeed\(previous,data.notifications/);
  assert.doesNotMatch(inbox,/fetch\(|setInterval\(/);
});
test("financial previews are locked until the committed ledger revision has been loaded",()=>{
  const panel=read("components/groups/settlement-cycle-finance-panel.tsx");
  assert.match(panel,/const locked=busy\|\|refreshing\|\|mutating\|\|loadedKey!==readKey/);
  assert.match(panel,/if\(mutation.current\|\|locked\|\|!enabled\)return false/);
  assert.match(panel,/serverRevision\+":"\+revision/);
  assert.match(panel,/\{visible.map\(/);
  assert.doesNotMatch(panel,/\{!busy&&visible.map\(/);
});
test("automatic batch defers only the full cycle reconciliation, not conservation checks",()=>{
  const applications=read("lib/settlement-cycles/applications.ts");
  const batch=read("lib/settlement-cycles/automatic-zero.ts");
  const snapshot=read("lib/settlement-cycles/snapshot.ts");
  assert.match(applications,/SET CONSTRAINTS bn004_conservation_on_commit IMMEDIATE/);
  assert.match(applications,/if\(!automatic\)await recordEligibleCycleCompletions/);
  assert.match(batch,/await recordEligibleCycleCompletions\(client,groupId,\[cycleId\],actorId\)/);
  assert.match(snapshot,/if\(!reconciliation.enabled\)await recordEligibleCycleCompletions/);
});
