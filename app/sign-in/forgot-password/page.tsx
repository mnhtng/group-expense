"use client";
import {Suspense,useEffect,useState,useRef} from "react";
import {useRouter,useSearchParams} from "next/navigation";
import Link from "next/link";
import {authClient} from "@/lib/auth-client";
import {safeReturnTo} from "@/lib/security/route-policy";
import {AppIcon} from "@/components/ui/app-icon";

const inputClass="w-full rounded-xl border bg-card p-3";
function ForgotPasswordForm(){
  const router=useRouter();
  const search=useSearchParams();
  const returnTo=safeReturnTo(search.get("returnTo"));
  const [email,setEmail]=useState("");
  const [step,setStep]=useState<"email"|"otp"|"done">("email");
  const [busy,setBusy]=useState(false);
  const locked=useRef(false);
  const [error,setError]=useState("");
  const [deadline,setDeadline]=useState(0);
  const [seconds,setSeconds]=useState(0);
  useEffect(()=>{
    if(!deadline)return;
    const update=()=>setSeconds(Math.max(0,Math.ceil((deadline-Date.now())/1000)));
    update();
    const timer=window.setInterval(update,1000);
    return ()=>window.clearInterval(timer);
  },[deadline]);
  async function requestCode(){
    if(locked.current)return;
    locked.current=true;setBusy(true);setError("");
    try{
      const result=await authClient.emailOtp.requestPasswordReset({email:email.trim().toLowerCase()});
      if(result.error){setError("Chưa thể gửi mã. Vui lòng thử lại sau.");return;}
      setStep("otp");setDeadline(Date.now()+60000);setSeconds(60);
    }catch{setError("Không thể kết nối. Vui lòng thử lại.");}
    finally{locked.current=false;setBusy(false);}
  }
  async function reset(form:FormData){
    if(locked.current)return;
    locked.current=true;setBusy(true);setError("");
    const password=String(form.get("password")??"");
    const address=email.trim().toLowerCase();
    let changed=false;
    try{
      const result=await authClient.emailOtp.resetPassword({email:address,otp:String(form.get("otp")??""),password});
      if(result.error){setError("Mã không hợp lệ, hết hạn hoặc đã dùng. Hãy kiểm tra lại mã và mật khẩu.");return;}
      changed=true;
      const signed=await authClient.signIn.email({email:address,password,rememberMe:true});
      if(signed.error){setStep("done");return;}
      router.replace(returnTo);router.refresh();
    }catch{
      if(changed)setStep("done");
      else setError("Không thể xác nhận. Vui lòng kiểm tra kết nối hoặc thử đăng nhập bằng mật khẩu mới.");
    }finally{locked.current=false;setBusy(false);}
  }
  return <main className="app-page auth-page space-y-6">
    <Link href={"/sign-in?"+new URLSearchParams({returnTo})} className="app-back"><AppIcon name="back" size={20}/>Đăng nhập</Link>
    <h1 className="app-title">{step==="email"?"Quên mật khẩu":"Đặt lại mật khẩu"}</h1>
    {step==="email"?<form action={requestCode} className="space-y-3">
      <p className="app-caption">Nhập email tài khoản để nhận mã xác nhận.</p>
      <label className="block space-y-2 font-medium"><span>Email</span>
        <input type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}
          maxLength={254} className={inputClass} placeholder="ban@example.com" disabled={busy}/>
      </label>
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
      <button disabled={busy} className="app-action w-full">{busy?"Đang gửi…":"Gửi mã xác nhận"}</button>
    </form>:step==="otp"?<form action={reset} className="space-y-3">
      <p className="app-caption break-words">Nếu email tồn tại, mã xác nhận đã được yêu cầu gửi đến {email}. Kiểm tra cả thư rác.</p>
      <label className="block space-y-2 font-medium"><span>Mã xác nhận</span>
        <input type="text" name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
          required placeholder="000000" className={inputClass+" text-center text-xl tracking-[0.4em] tabular-nums"} disabled={busy}/>
      </label>
      <label className="block space-y-2 font-medium"><span>Mật khẩu mới</span>
        <input type="password" name="password" autoComplete="new-password" minLength={10} maxLength={128}
          required placeholder="Tối thiểu 10 ký tự" className={inputClass} disabled={busy}/>
      </label>
      {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
      <button disabled={busy} className="app-action w-full">{busy?"Đang xác nhận…":"Đổi mật khẩu và đăng nhập"}</button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button type="button" disabled={busy||seconds>0} onClick={()=>void requestCode()} className="underline disabled:no-underline disabled:opacity-50">{seconds>0?`Gửi lại sau ${seconds}s`:"Gửi lại mã"}</button>
        <button type="button" disabled={busy} onClick={()=>{setStep("email");setError("");}} className="underline">Đổi email</button>
      </div>
    </form>:<div className="space-y-3">
      <p role="status">Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.</p>
      <Link href={"/sign-in?"+new URLSearchParams({returnTo})} className="app-action w-full">Đăng nhập</Link>
    </div>}
  </main>;
}
export default function ForgotPasswordPage(){return <Suspense><ForgotPasswordForm/></Suspense>;}
