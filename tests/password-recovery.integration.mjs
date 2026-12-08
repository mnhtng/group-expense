import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {betterAuth} from "better-auth";
import pg from "pg";
import {passwordResetOTP,RESET_DISABLED_PATHS} from "../lib/auth/password-reset-otp.ts";
import {reserveRecoveryMail} from "../lib/auth/recovery-mail-limit.ts";

test("password reset requires a real, one-use OTP and revokes old sessions",async()=>{
  if(!process.env.DATABASE_URL)return;
  assert.equal(process.env.CI,"true","use disposable CI database only");
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL});
  const delivered=[];
  const auth=betterAuth({
    database:pool,
    baseURL:process.env.BETTER_AUTH_URL??"http://localhost:3000",
    secret:process.env.BETTER_AUTH_SECRET??"ci-test-secret-at-least-32-chars-long",
    emailAndPassword:{enabled:true,minPasswordLength:10,revokeSessionsOnPasswordReset:true},
    disabledPaths:[...RESET_DISABLED_PATHS],
    plugins:[passwordResetOTP(async(email,otp)=>{delivered.push({email,otp});})],
  });
  try{
    const email="otp-"+randomUUID()+"@example.test";
    const oldPassword="Old-test-password-123!";
    const newPassword="New-test-password-456!";
    const user=await auth.api.signUpEmail({body:{name:"OTP Tester",email,password:oldPassword}});
    await auth.api.requestPasswordResetEmailOTP({body:{email:"unknown-"+randomUUID()+"@example.test"}});
    assert.equal(delivered.length,0);
    await auth.api.requestPasswordResetEmailOTP({body:{email}});
    assert.equal(delivered.length,1);
    assert.equal(delivered[0].email,email);
    const otp=delivered[0].otp;
    assert.match(otp,/^\d{6}$/);
    const wrong=otp==="000000"?"111111":"000000";
    await assert.rejects(auth.api.resetPasswordEmailOTP({body:{email,otp:wrong,password:newPassword}}));
    await auth.api.resetPasswordEmailOTP({body:{email,otp,password:newPassword}});
    const old=await pool.query('SELECT count(*)::int AS n FROM "session" WHERE "userId"=$1',[user.user.id]);
    assert.equal(old.rows[0].n,0);
    await assert.rejects(auth.api.resetPasswordEmailOTP({body:{email,otp,password:"Another-password-789!"}}));
    await assert.rejects(auth.api.signInEmail({body:{email,password:oldPassword}}));
    assert.equal((await auth.api.signInEmail({body:{email,password:newPassword,rememberMe:true}})).user.email,email);
    const target="rate-"+randomUUID()+"@example.test";
    const checks=await Promise.all(Array.from({length:5},()=>reserveRecoveryMail(pool,target,"test-rate-secret")));
    assert.equal(checks.filter(Boolean).length,1,"concurrent send requests obey persistent cooldown");
  }finally{await pool.end();}
});
