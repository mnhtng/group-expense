export const SESSION_REFRESH_INTERVAL_MS=5*60*1000;
type Fetcher=typeof fetch;

/** A GET must not consume the server refresh window. Only a valid session
 * marked as due receives a same-origin POST that renews the HTTP-only cookie. */
export async function refreshBrowserSession(fetcher:Fetcher,signal:AbortSignal):Promise<void>{
  const endpoint="/api/auth/get-session";
  const common:RequestInit={credentials:"same-origin",cache:"no-store",signal};
  const response=await fetcher(endpoint,common);
  if(!response.ok||signal.aborted)return;
  const data=await response.json();
  if(!data?.session?.id||data.needsRefresh!==true||signal.aborted)return;
  await fetcher(endpoint,{...common,method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
}
