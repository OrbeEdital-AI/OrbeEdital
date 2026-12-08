import {describe,expect,it,vi} from "vitest";
import {createTRPCClient,httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "./routers";
import { createCsrfFetch } from "../client/src/lib/csrfFetch";
import { CSRF_REJECTION_HEADER, CSRF_REJECTION_VALUE, CSRF_REJECTION_MESSAGE, csrfRejectionEnvelope } from "../shared/csrf-transport";

const path="/api/trpc/opportunities.recordSearch?batch=1";
const success=()=>Response.json([{result:{data:{json:{recorded:true}}}}]);
const csrfError=(old=false)=> old ? Response.json({error:{message:CSRF_REJECTION_MESSAGE}},{status:403}) :
  Response.json(csrfRejectionEnvelope,{status:403,headers:{[CSRF_REJECTION_HEADER]:CSRF_REJECTION_VALUE}});
const makeRequest=(handler: (token:string|null)=>Response|Promise<Response>)=>{
  let token: string|undefined;
  let refresh=0;
  const mock=vi.fn<typeof fetch>(async (url,init)=>{
    if(url==="/api/auth/csrf"){refresh++;token="fresh-token";return Response.json({token});}
    return handler(new Headers(init?.headers).get("x-csrf-token"));
  });
  return {link:createCsrfFetch(mock,()=>token),mock,refresh:()=>refresh,token:(value:string|undefined)=>{token=value;}};
};
const clientFor = (fetch:typeof globalThis.fetch) => createTRPCClient<AppRouter>({links:[httpBatchLink({url:"/api/trpc", transformer:superjson,fetch})]});

describe("expired CSRF does not block search",()=>{
  it("reproduces the legacy transform error and fixes it before counting a search", async()=>{
    const legacy=makeRequest(()=>csrfError(true));
    await expect(clientFor(legacy.mock).opportunities.recordSearch.mutate()).rejects.toThrow("Unable to transform response from server");
    let committed=0;
    const safe=makeRequest(token=>{if(token!=="fresh-token")return csrfError(true); committed++;return success();});
    await expect(clientFor(safe.link.fetch).opportunities.recordSearch.mutate()).resolves.toEqual({recorded:true});
    expect(committed).toBe(1);
    expect(safe.refresh()).toBe(1);
  });

  it("keeps a coherent tRPC error if refresh cannot provide a browser cookie",async()=>{
    const raw=vi.fn<typeof fetch>(async input=>input==="/api/auth/csrf"?Response.json({ok:true}):csrfError());
    const guard=createCsrfFetch(raw,()=>undefined);
    await expect(clientFor(guard.fetch).opportunities.recordSearch.mutate()).rejects.toMatchObject({message:CSRF_REJECTION_MESSAGE,data:{code:"FORBIDDEN"}});
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it("does not retry a plan refusal or unknown timeout",async()=>{
    const quota="Limite de pesquisas do plano atingido.";
    const setup=makeRequest(()=>Response.json({error:{json:{message:quota,code:-32029,data:{code:"TOO_MANY_REQUESTS",httpStatus:429}}}},{status:429}));
    await expect(clientFor(setup.link.fetch).opportunities.recordSearch.mutate()).rejects.toMatchObject({message:quota});
    expect(setup.mock).toHaveBeenCalledTimes(1);
    const outage=makeRequest(()=>new Response("timeout",{status:504}));
    expect((await outage.link.fetch(path,{method:"POST"})).status).toBe(504);
    expect(outage.mock).toHaveBeenCalledTimes(1);
    const authDenied=makeRequest(()=>Response.json({error:{json:{message:"Permissão negada",code:-32003}}},{status:403}));
    expect((await authDenied.link.fetch(path,{method:"POST"})).status).toBe(403);
    expect(authDenied.mock).toHaveBeenCalledTimes(1);
  });

  it("shares refresh between concurrent rejected requests and retries each at most once",async()=>{
    const {link,refresh,mock}=makeRequest(()=>csrfError());
    const [a,b]=await Promise.all([link.fetch(path,{method:"POST"}),link.fetch(path,{method:"POST"})]);
    expect(a.status).toBe(403);expect(b.status).toBe(403);
    expect(refresh()).toBe(1);expect(mock).toHaveBeenCalledTimes(5);
  });

  it("never sends token or retry to other origins and does not replay expired GET requests",async()=>{
    const {link,refresh,mock}=makeRequest(()=>csrfError());
    await link.fetch("https://example.invalid/api/trpc/opportunities.recordSearch",{method:"POST"});
    await link.fetch("/api/trpc/opportunities.search",{method:"GET"});
    expect(refresh()).toBe(0);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
