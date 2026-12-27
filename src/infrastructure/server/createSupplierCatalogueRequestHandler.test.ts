import { describe, expect, it, vi } from "vitest";
import type { SupplierCatalogueRepository } from "@/application/ports/SupplierCatalogueRepository";
import { createSupplierCatalogueRequestHandler } from "./createSupplierCatalogueRequestHandler";

const entry={
  entryId:"entry-1",supplierId:"supplier-1",productId:"product-1",supplierSku:"SKU-1",
  catalogueStatus:"draft" as const,createdBy:"session-user",
  createdAt:"2026-12-28T10:00:00.000Z",updatedAt:"2026-12-28T10:00:00.000Z",
  publishedAt:null,withdrawnAt:null,
};
const harness=(authenticated=true)=>{
  const repository={
    listEntries:vi.fn(async()=>[entry]),
    createDraft:vi.fn(async()=>({entry,replayed:false})),
    updateDraft:vi.fn(async()=>({entry:{...entry,supplierSku:"SKU-UPDATED"},replayed:false})),
    publishDraft:vi.fn(async()=>({entry:{...entry,catalogueStatus:"published"},replayed:false})),
  } as unknown as SupplierCatalogueRepository;
  const authenticator={authenticate:vi.fn(async(_request:Request,mode:"read"|"write")=>
    authenticated?{ownerId:"session-user"}:null)};
  const handler=createSupplierCatalogueRequestHandler({
    authenticator,repository,now:()=>new Date("2026-12-28T10:00:00.000Z"),
  });
  return {handler,repository,authenticator};
};
const url="https://buildverse.test/api/v1/market/suppliers/supplier-1/catalogue-entries";

describe("supplier catalogue HTTP API",()=>{
  it("requires an authenticated session for reads",async()=>{
    const h=harness(false);
    const response=await h.handler(new Request(url));
    expect(response.status).toBe(401);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"read");
    expect(h.repository.listEntries).not.toHaveBeenCalled();
  });

  it("lists entries using session-derived identity",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url+"?actorUserId=attacker"));
    expect(response.status).toBe(200);
    expect(h.repository.listEntries).toHaveBeenCalledWith("supplier-1","session-user");
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"read");
  });

  it("requires write authentication, JSON and an idempotency key before creating a draft",async()=>{
    const h=harness();
    const missingKey=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({productId:"product-1"})}));
    expect(missingKey.status).toBe(400);
    const missingJson=await h.handler(new Request(url,{method:"POST",headers:{"idempotency-key":"key-1"},body:JSON.stringify({productId:"product-1"})}));
    expect(missingJson.status).toBe(415);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"write");
    expect(h.repository.createDraft).not.toHaveBeenCalled();
  });

  it("rejects extra client identity fields and malformed payloads",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"key-1"},body:JSON.stringify({productId:"product-1",actorUserId:"attacker"})}));
    expect(response.status).toBe(400);
    expect(h.repository.createDraft).not.toHaveBeenCalled();
  });

  it("creates a draft using the authenticated actor and server-computed payload hash",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"key-1"},body:JSON.stringify({productId:"product-1",supplierSku:"SKU-1"})}));
    expect(response.status).toBe(201);
    expect(h.repository.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      supplierId:"supplier-1",productId:"product-1",supplierSku:"SKU-1",
      actorUserId:"session-user",idempotencyKey:"key-1",
      payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/),
      now:"2026-12-28T10:00:00.000Z",
    }));
  });

  it("returns replay status and maps permission failures without leaking internals",async()=>{
    const h=harness();
    vi.mocked(h.repository.createDraft).mockResolvedValueOnce({entry,replayed:true});
    const replay=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"key-1"},body:JSON.stringify({productId:"product-1",supplierSku:"SKU-1"})}));
    expect(replay.status).toBe(200);
    vi.mocked(h.repository.createDraft).mockRejectedValueOnce(new Error("Forbidden: current supplier identity evidence expired"));
    const denied=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"key-2"},body:JSON.stringify({productId:"product-1"})}));
    expect(denied.status).toBe(403);
    await expect(denied.json()).resolves.toEqual({code:"FORBIDDEN"});
  });

  it("updates only the supplier SKU of a draft using session identity and an idempotency key",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url+"/entry-1",{method:"PATCH",headers:{"content-type":"application/json","idempotency-key":"edit-1"},body:JSON.stringify({supplierSku:"SKU-UPDATED"})}));
    expect(response.status).toBe(200);
    expect(h.repository.updateDraft).toHaveBeenCalledWith(expect.objectContaining({
      supplierId:"supplier-1",entryId:"entry-1",supplierSku:"SKU-UPDATED",actorUserId:"session-user",
      idempotencyKey:"edit-1",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/),
      now:"2026-12-28T10:00:00.000Z",
    }));
  });

  it("rejects client-supplied identity and unsupported draft edits",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url+"/entry-1",{method:"PATCH",headers:{"content-type":"application/json","idempotency-key":"edit-2"},body:JSON.stringify({supplierSku:"SKU-2",actorUserId:"attacker"})}));
    expect(response.status).toBe(400);
    expect(h.repository.updateDraft).not.toHaveBeenCalled();
  });

  it("publishes a draft with authenticated session identity and idempotency",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url+"/entry-1/publish",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"publish-1"},body:"{}"}));
    expect(response.status).toBe(200);
    expect(h.repository.publishDraft).toHaveBeenCalledWith(expect.objectContaining({supplierId:"supplier-1",entryId:"entry-1",actorUserId:"session-user",idempotencyKey:"publish-1",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/)}));
  });
  it("rejects extra fields on publication request",async()=>{
    const h=harness();
    const response=await h.handler(new Request(url+"/entry-1/publish",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"publish-2"},body:JSON.stringify({actorUserId:"attacker"})}));
    expect(response.status).toBe(400);expect(h.repository.publishDraft).not.toHaveBeenCalled();
  });
  it("rejects unknown routes and unsupported methods",async()=>{
    const h=harness();
    expect((await h.handler(new Request("https://buildverse.test/api/v1/market/suppliers/supplier-1/catalogue"))).status).toBe(404);
    expect((await h.handler(new Request(url,{method:"DELETE"}))).status).toBe(405);
  });
});
