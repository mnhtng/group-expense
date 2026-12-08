import {createHmac,randomUUID} from "node:crypto";
import type {Pool} from "pg";

const prefix="group-expense:recovery-mail-rate:v1:";
/** Persist mail quota using reserved verification identifiers, separate from
 * Better Auth OTP records. Only hashed email keys, never raw emails or OTPs.
 * Global transaction lock prevents concurrent serverless workers bypassing caps. */
export async function reserveRecoveryMail(pool:Pool,email:string,secret:string):Promise<boolean>{
  const key=prefix+createHmac("sha256",secret).update(email.trim().toLowerCase()).digest("hex");
  const c=await pool.connect();
  try{
    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout='3s'");
    await c.query("SELECT pg_advisory_xact_lock(240012,2026)");
    await c.query(`DELETE FROM "verification" WHERE "identifier" LIKE $1 AND "expiresAt"<=now()`,[prefix+"%"]);
    const {rows:[usage]}=await c.query(`SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE "identifier"=$2 AND "createdAt">now()-interval '1 hour')::int AS hourly,
      count(*) FILTER (WHERE "identifier"=$2 AND "createdAt">now()-interval '60 seconds')::int AS recent
      FROM "verification" WHERE "identifier" LIKE $1 AND "expiresAt">now()`,[prefix+"%",key]);
    const allowed=usage.total<100&&usage.hourly<5&&usage.recent===0;
    if(allowed)await c.query(`INSERT INTO "verification"("id","identifier","value","expiresAt")
      VALUES($1,$2,'mail-attempt',now()+interval '24 hours')`,[randomUUID(),key]);
    await c.query("COMMIT");
    return allowed;
  }catch(e){
    await c.query("ROLLBACK").catch(()=>{});
    throw e;
  }finally{c.release();}
}
