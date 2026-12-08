import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadMigrationManifest,verifyManifest,checkReleaseSchema,releaseGateMode} from "../db/release-schema-gate.mjs";

const manifest=[
  {filename:"032_unlocked_cycle_amendments.sql",checksum_sha256:"a".repeat(64)},
  {filename:"033_automatic_zero_setoff.sql",checksum_sha256:"b".repeat(64)},
];

test("release requires exact migration names and checksums, not just count",()=>{
  verifyManifest(manifest,manifest);
  assert.throws(()=>verifyManifest(manifest,manifest.slice(0,1)),/Missing: 033/);
  assert.throws(()=>verifyManifest(manifest,[manifest[0],{...manifest[1],checksum_sha256:"c".repeat(64)}]),/Checksum mismatch: 033/);
  assert.throws(()=>verifyManifest(manifest,[...manifest,{filename:"034_future.sql",checksum_sha256:"x"}]),/Unexpected migration entries/);
  assert.throws(()=>verifyManifest(manifest,[...manifest,manifest[0]]),/Duplicate migration/);
  assert.throws(()=>verifyManifest([],[]),/empty/);
});

function client({target="production",applied=manifest,proof=true,missingColumn=false,dismissProof=true,role,readOnly="on",database="group_expense"}={}){
  const queries=[];
  return {queries,async query(sql){
    queries.push(sql);
    if(sql.startsWith("SELECT current_database"))return {rows:[{database,role:role??(target==="production"?"rr005_production_app_20261109":"rr005_staging_app_20261109"),read_only:readOnly}]};
    if(sql.includes("public.schema_migrations"))return {rows:applied};
    if(sql.includes("SELECT origin")&&missingColumn)throw Object.assign(new Error("missing column"),{code:"42703"});
    if(sql.includes("AS dismiss_ok"))return {rows:[{dismiss_ok:dismissProof,constraint_ok:dismissProof}]};
    if(sql.includes("AS trigger_ok"))return {rows:[{trigger_ok:proof,function_ok:proof,proposal_ok:proof}]};
    return {rows:[]};
  }};
}

test("both environments use a read-only transaction and exact role",async()=>{
  for(const target of ["production","preview"]){
    const c=client({target});
    await checkReleaseSchema(c,manifest,target);
    assert.equal(c.queries[0],"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    assert.equal(c.queries.at(-1),"COMMIT");
    assert.ok(c.queries.every(q=>/^(BEGIN|SET LOCAL|SELECT|COMMIT)/.test(q)));
  }
});
test("missing migration blocks before schema access, rolls back",async()=>{
  const c=client({applied:manifest.slice(0,1)});
  await assert.rejects(checkReleaseSchema(c,manifest,"production"),/Missing: 033/);
  assert.equal(c.queries.at(-1),"ROLLBACK");
  assert.ok(!c.queries.some(q=>q.includes("SELECT origin")));
});
test("wrong environment or owner credential, disabled read-only, or physical drift block deployment",async()=>{
  for(const opts of [{role:"group_expense_owner"},{target:"preview"},{database:"other"},{readOnly:"off"},{proof:false},{missingColumn:true}]){
    const c=client(opts);
    await assert.rejects(checkReleaseSchema(c,manifest,"production"));
    assert.equal(c.queries.at(-1),"ROLLBACK");
    assert.ok(!c.queries.includes("COMMIT"));
  }
  const c=client();
  await assert.rejects(checkReleaseSchema(c,manifest,"unknown"),/Unsupported/);
  assert.equal(c.queries.length,0);
});
test("Vercel runs mandatory schema gate before Next build and repository manifest loads",async()=>{
  const config=JSON.parse(readFileSync(new URL("../vercel.json",import.meta.url),"utf8"));
  const pkg=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
  assert.equal(config.buildCommand,"pnpm db:release-check && pnpm build");
  assert.equal(pkg.scripts["db:release-check"],"node db/release-schema-gate.mjs");
  const actual=await loadMigrationManifest();
  assert.ok(actual.length>=33);
  assert.equal(actual.find(x=>x.filename==="033_automatic_zero_setoff.sql")?.checksum_sha256,"d338f09062b71360fba2d8e95d74c9f0583fca854060f670faa651afa3d2f45c");
});

test("only explicitly identified unconfigured feature previews may compile without a DB",()=>{
  assert.equal(releaseGateMode({VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"feat/demo"}),"compile-only");
  for(const env of [
    {VERCEL_ENV:"production",VERCEL_GIT_COMMIT_REF:"main"},
    {VERCEL_ENV:"production",VERCEL_GIT_COMMIT_REF:"feat/demo"},
    {VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"develop"},
    {VERCEL_ENV:"preview"},
  ])assert.throws(()=>releaseGateMode(env),/DATABASE_URL is required/);
  assert.equal(releaseGateMode({VERCEL_ENV:"production",DATABASE_URL:"configured"}),"verify");
  assert.equal(releaseGateMode({VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"develop",DATABASE_URL:"configured"}),"verify");
  assert.equal(releaseGateMode({VERCEL_ENV:"preview",VERCEL_GIT_COMMIT_REF:"feat/demo",DATABASE_URL:"configured"}),"verify");
});


test("notification dismissal release requires the new column, constraint and scoped UPDATE privilege",async()=>{
  const latest=[...manifest,{filename:"034_notification_dismissal.sql",checksum_sha256:"d".repeat(64)}];
  const c=client({applied:latest});
  await checkReleaseSchema(c,latest,"production");
  assert.ok(c.queries.some(q=>q.includes("SELECT dismissed_at")));
  const denied=client({applied:latest,dismissProof:false});
  await assert.rejects(checkReleaseSchema(denied,latest,"production"),/Notification dismissal schema or runtime permission proof failed/);
  assert.equal(denied.queries.at(-1),"ROLLBACK");
});
