import "server-only";
import nodemailer from "nodemailer";
import {pool} from "@/lib/db/pool";
import {reserveRecoveryMail} from "@/lib/auth/recovery-mail-limit";

function config(){
  const user=process.env.SMTP_USER?.trim();
  const pass=process.env.SMTP_PASSWORD?.replace(/\s/g,"");
  const secret=process.env.BETTER_AUTH_SECRET;
  return user&&/^[^\s@]+@gmail\.com$/i.test(user)&&pass?.length===16&&secret
    ?{user,pass,secret}:null;
}
export function gmailRecoveryConfigured(){return config()!==null;}

export async function sendPasswordResetMail(email:string,otp:string){
  const cfg=config();
  if(!cfg||!/^\d{6}$/.test(otp))return;
  // Never distinguish an existing account from an unknown email on failure.
  // The OTP still must be received and verified to reset a password.
  try{
    if(!await reserveRecoveryMail(pool,email,cfg.secret))return;
    const transport=nodemailer.createTransport({
      host:"smtp.gmail.com",port:465,secure:true,
      auth:{user:cfg.user,pass:cfg.pass},
      connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000,
      tls:{minVersion:"TLSv1.2"},
      logger:false,debug:false,
    });
    try{
      await transport.sendMail({
        from:{name:"Group Expense",address:cfg.user},to:[{address:email,name:""}],
        subject:"Mã đặt lại mật khẩu Group Expense",
        text:`Mã xác nhận của bạn: ${otp}\nMã có hiệu lực trong 5 phút. Không chia sẻ mã này với bất kỳ ai. Nếu bạn không yêu cầu, hãy bỏ qua email.\nGroup Expense`,
      });
    }finally{transport.close();}
  }catch{
    // No exception detail, email, OTP or SMTP credentials in application logs.
    console.error("[auth] Password recovery email delivery failed.");
  }
}
