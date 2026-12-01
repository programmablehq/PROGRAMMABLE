import { AIRequestError, isTransientAIReadError, retryAfterMs, type AISessionHeaders } from "@/lib/custom-ai/client";
import type { PlatformAPI } from "./types";

/** Mutations are never retried here: callers retain their idempotency key. */
export function platformAPI(headers:AISessionHeaders):PlatformAPI {
  return async<T>(path:string,options:Parameters<PlatformAPI>[1]={})=>{
    if(!/^\/[a-z]+(?:\?|$)/.test(path))throw Error("Invalid project request.");
    const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(45_000)]):AbortSignal.timeout(45_000);
    const credentials=await headers();signal.throwIfAborted();
    const response=await fetch(`/api/custom-ai/platform${path}`,{method:options.method??(options.body===undefined?"GET":"POST"),
      credentials:"same-origin",cache:"no-store",signal,headers:{...credentials,...(options.body===undefined?{}:{"Content-Type":"application/json"})},
      ...(options.body===undefined?{}:{body:JSON.stringify(options.body)})});
    const value=await response.json().catch(()=>null);
    if(!response.ok)throw new AIRequestError(typeof value?.error==="string"?value.error:"The project could not be loaded. Your saved work is kept.",response.status,retryAfterMs(response),typeof value?.code==="string"?value.code:"response");
    if(value===null)throw new AIRequestError("The service returned an unreadable result. Reload to check your saved work.",502,0,"response");
    return value as T;
  };
}

export function progressReadRetryMs(cause: unknown, consecutiveFailures: number): number | undefined {
  if (consecutiveFailures >= 3 || !isTransientAIReadError(cause)) return undefined;
  const backoff = 5_000 * 2 ** (consecutiveFailures - 1);
  const delay = Math.max(backoff, cause instanceof AIRequestError ? cause.retryAfterMs : 0);
  // A larger value overflows a browser timer. Leave the saved run paused.
  return delay <= 2_147_483_647 ? delay : undefined;
}
export async function textHash(text:string){
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return `sha256:${Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,"0")).join("")}`;
}
export function publicAppURL(value:string|null|undefined){
  try {const url=new URL(value??"");return url.protocol==="https:"&&!url.username&&!url.password&&url.hostname.endsWith(".vercel.app")?url.href:null;}catch{return null;}
}
export const isActiveRun=(state:string)=>state==="queued"||state==="running";
