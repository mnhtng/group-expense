import {emailOTP} from "better-auth/plugins";

export const RESET_DISABLED_PATHS=[
  "/email-otp/send-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/check-verification-otp",
  "/sign-in/email-otp",
  "/forget-password/email-otp",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
] as const;

/** Only password-reset OTPs are delivered; no implicit registration or OTP sign-in. */
export function passwordResetOTP(deliver:(email:string,otp:string)=>Promise<void>){
  return emailOTP({
    otpLength:6,
    expiresIn:300,
    allowedAttempts:5,
    storeOTP:"hashed",
    disableSignUp:true,
    async sendVerificationOTP({email,otp,type}){
      if(type==="forget-password")await deliver(email,otp);
    },
  });
}
