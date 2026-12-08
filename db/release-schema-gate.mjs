import {createHash} from "node:crypto";
import {readdir,readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import pg from "pg";
import {resolveDatabaseUrl} from "./connection.mjs";

const directory=fileURLToPath(new URL("./migrations/",import.meta.url));
const identities=Object.freeze({
  production:"rr005_production_app_20261109",
  preview:"rr005_staging_app_20261109",
});

class GateError extends Error {}

export async function loadMigrationManifest(dir=directory){
  const filenames=(await readdir(dir)).filter(name=>/^\d+_[\w-]+\.sql$/.test(name)).sort();
  if(!filenames.length)throw new GateError("Migration manifest is empty.");
  return Promise.all(filenames.map(async filename=>({
    filename,checksum_sha256:createHash("sha256").update(await readFile(resolve(dir,filename))).digest("hex"),
  })));
}

export function verifyManifest(expected,applied){
  if(!expected.length)throw new GateError("Migration manifest is empty.");
  const live=new Map(applied.map(row=>[row.filename,row.checksum_sha256]));
  const known=new Set(expected.map(row=>row.filename));
  const missing=expected.filter(row=>!live.has(row.filename)).map(row=>row.filename);
  const changed=expected.filter(row=>live.has(row.filename)&&live.get(row.filename)!==row.checksum_sha256).map(row=>row.filename);
  const unexpected=applied.filter(row=>!known.has(row.filename)).map(row=>row.filename);
  if(missing.length||changed.length||unexpected.length||live.size!==applied.length){
    // Print only repository filenames, never database connection details or
    // untrusted text from the target database's migration ledger.
    throw new GateError([
      "Database schema does not match this release.",
      missing.length?"Missing: "+missing.join(", "):"",
      changed.length?"Checksum mismatch: "+changed.join(", "):"",
      unexpected.length?"Unexpected migration entries: "+unexpected.length:"",
      live.size!==applied.length?"Duplicate migration entries.":"",
    ].filter(Boolean).join(" "));
  }
}

/** Use the exact runtime credential, never the migration owner. No writes,
 * no DDL, no automatic migrations, no bypass on failure. */
export async function checkReleaseSchema(client,expected,target){
  if(!Object.hasOwn(identities,target))throw new GateError("Unsupported deployment target; refusing schema check.");
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try{
    await client.query("SET LOCAL statement_timeout = '15s'");
    const {rows:[identity]}=await client.query(
      "SELECT current_database() AS database,current_user AS role, current_setting('transaction_read_only') AS read_only");
    if(identity?.database!=="group_expense"||identity?.role!==identities[target]||identity?.read_only!=="on")
      throw new GateError("Unexpected database or runtime role for deployment target.");
    const {rows}=await client.query("SELECT filename,checksum_sha256 FROM public.schema_migrations ORDER BY filename");
    verifyManifest(expected,rows);
    // SC033 was present in code but absent in production. Also verify the
    // physical schema; a ledger entry by itself is not sufficient proof.
    if(expected.some(row=>row.filename==="033_automatic_zero_setoff.sql")){
      await client.query("SELECT origin FROM public.group_settlement_bilateral_applications LIMIT 0");
      const {rows:[proof]}=await client.query(`SELECT
        EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.group_settlement_bilateral_applications'::regclass
          AND tgname='sc033_zero_intent_resolution' AND NOT tgisinternal AND tgenabled IN ('O','A')) AS trigger_ok,
        to_regprocedure('public.sc033_resolve_zero_intent()') IS NOT NULL AS function_ok,
        EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.group_settlement_bilateral_proposals'::regclass
          AND conname='bn030_proposal_origin_chk' AND convalidated AND pg_get_constraintdef(oid) LIKE '%automatic_zero%') AS proposal_ok`);
      if(!proof?.trigger_ok||!proof.function_ok||!proof.proposal_ok)
        throw new GateError("SC033 physical schema proof failed.");
    }
    if(expected.some(row=>row.filename==="034_notification_dismissal.sql")){
      await client.query("SELECT dismissed_at FROM public.notifications LIMIT 0");
      const {rows:[proof]}=await client.query(`SELECT
        has_column_privilege(current_user,'public.notifications','dismissed_at','UPDATE') AS dismiss_ok,
        EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.notifications'::regclass
          AND conname='notifications_dismissed_requires_read' AND convalidated) AS constraint_ok`);
      if(!proof?.dismiss_ok||!proof.constraint_ok)
        throw new GateError("Notification dismissal schema or runtime permission proof failed.");
    }
    await client.query("COMMIT");
  }catch(error){
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  }
}

export function releaseGateMode(env){
  const target=env.VERCEL_ENV;
  if(!Object.hasOwn(identities,target))throw new GateError("VERCEL_ENV must be production or preview.");
  // Only Git feature previews without runtime credentials may compile without
  // live DB verification. develop and every production deployment must fail
  // closed, even when DATABASE_URL is missing. Unknown ref also fails closed.
  if(target==="preview"&&env.VERCEL_GIT_COMMIT_REF&&
    env.VERCEL_GIT_COMMIT_REF!=="develop"&&!env.DATABASE_URL)return "compile-only";
  if(!env.DATABASE_URL)throw new GateError("Runtime DATABASE_URL is required for this deployment.");
  return "verify";
}

async function main(){
  const target=process.env.VERCEL_ENV;
  if(releaseGateMode(process.env)==="compile-only"){
    console.log("[schema-gate] COMPILE ONLY: unconfigured feature preview; not a verified release.");
    return;
  }
  const manifest=await loadMigrationManifest();
  const client=new pg.Client({connectionString:resolveDatabaseUrl("runtime"),connectionTimeoutMillis:10000,query_timeout:20000});
  try{
    await client.connect();
    await checkReleaseSchema(client,manifest,target);
    console.log(`[schema-gate] PASS: ${target}, ${manifest.length}/${manifest.length} migrations; read-only runtime verification.`);
  }finally{await client.end();}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{
    // pg errors may contain connection details. Never log raw exceptions,
    // database rows, hostnames, passwords, or environment values.
    const message=error instanceof GateError?error.message:
      "Database schema verification unavailable or failed ("+
      (/^[A-Z0-9_]{3,20}$/.test(error?.code??"")?error.code:"UNKNOWN")+").";
    console.error("[schema-gate] BLOCKED: "+message);
    process.exitCode=1;
  });
}
