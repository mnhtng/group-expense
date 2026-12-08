import { test } from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import { mergeNotificationFeed } from "../lib/notifications/merge-feed.ts";

test("background first-page polling preserves previously loaded older pages",()=>{
  const old=[{id:"5",readAt:null},{id:"4",readAt:null},{id:"3",readAt:null}];
  const latest=[{id:"6",readAt:null},{id:"5",readAt:"2026-11-03T00:00:00Z"}];
  assert.deepEqual(mergeNotificationFeed(old,latest).map(x=>x.id),["6","5","4","3"]);
  assert.equal(mergeNotificationFeed(old,latest)[1].readAt,"2026-11-03T00:00:00Z");
});
test("older-page requests append unseen results without duplicating cards",()=>{
  const current=[{id:"5"},{id:"4"},{id:"3"}];
  const older=[{id:"3"},{id:"2"},{id:"1"}];
  assert.deepEqual(mergeNotificationFeed(current,older,true).map(x=>x.id),
    ["5","4","3","2","1"]);
});
test("empty background updates never clear already mounted notifications",()=>{
  assert.deepEqual(mergeNotificationFeed([{id:"a"}],[]),[{id:"a"}]);
});


test("dismiss read notifications preserves event identities and resets inbox pagination",()=>{
  const read=p=>readFileSync(p,"utf8");
  const service=read("lib/notifications/service.ts");
  const route=read("app/api/notifications/read/route.ts");
  const provider=read("components/notifications/notification-unread-provider.tsx");
  const migration=read("db/migrations/034_notification_dismissal.sql");
  assert.match(service,/WHERE n\.recipient_id=\$1 AND n\.dismissed_at IS NULL/);
  assert.match(service,/WHERE recipient_id=\$1 AND read_at IS NOT NULL AND dismissed_at IS NULL/);
  assert.match(route,/export const DELETE = withAuthenticatedApi/);
  assert.match(route,/dismissReadNotifications\(user\.id\)/);
  assert.match(provider,/loadedOlder\.current=false;setNextCursor\(null\);setRows\(\[\]\)/);
  assert.match(migration,/CHECK \(dismissed_at IS NULL OR read_at IS NOT NULL\)/);
  assert.doesNotMatch(migration,/DELETE FROM|DROP TABLE|UPDATE notifications SET/i);
});
