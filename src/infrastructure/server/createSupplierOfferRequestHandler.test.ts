import { describe, expect, it, vi } from "vitest";
import type { SupplierOfferRepository } from "@/application/ports/SupplierOfferRepository";
import { createSupplierOfferRequestHandler } from "./createSupplierOfferRequestHandler";
const offer={id:"offer-1",supplierId:"supplier-1",productId:"product-1",sourceType:"manual_quote" as const,sourceReference:"quote-1",observedAt:"2026-12-28T10:00:00.000Z",validUntil:"2026-12-29T10:00:00.000Z",priceMinor:125000,currency:"EUR",unit:"piece",taxRatePercent:19,taxIncluded:true,availability:"in_stock" as const,leadTimeDays:3,deliveryRegion:"DE-Hessen",deliveryTerms:null,verificationStatus:"unverified" as const,publicationStatus:"draft" as const};
const payload={productId:"product-1",sourceType:"manual_quote",sourceReference:"quote-1",validUntil:"2026-12-29T10:00:00.000Z",priceMinor:125000,currency:"EUR",unit:"piece",taxRatePercent:19,taxIncluded:true,availability:"in_stock",leadTimeDays:3,deliveryRegion:"DE-Hessen",deliveryTerms:null};
const harness=(authenticated=true)=>{
 const repository={listAuthorizedSuppliers:vi.fn(async()=>[{id:"supplier-1",legalName:"Supplier GmbH",displayName:"Supplier"}]),listOffers:vi.fn(async()=>[offer]),createDraft:vi.fn(async()=>({offer,replayed:false})),confirmDraft:vi.fn(async()=>({offer:{...offer,verificationStatus:"supplier_confirmed" as const},replayed:false})),publishDraft:vi.fn(async()=>({offer:{...offer,verificationStatus:"supplier_confirmed" as const,publicationStatus:"published" as const},replayed:false})),withdrawPublished:vi.fn(async()=>({offer:{...offer,verificationStatus:"supplier_confirmed" as const,publicationStatus:"withdrawn" as const},replayed:false})),createRevision:vi.fn(async(input:Parameters<SupplierOfferRepository["createRevision"]>[0])=>({offer:{...offer,id:"offer-2",sourceReference:input.sourceReference,verificationStatus:"unverified" as const,publicationStatus:"draft" as const},replayed:false}))} as unknown as SupplierOfferRepository;
 const authenticator={authenticate:vi.fn(async(_request:Request,_mode:"read"|"write")=>authenticated?{ownerId:"session-user"}:null)};
 const handler=createSupplierOfferRequestHandler({authenticator,repository,now:()=>new Date("2026-12-28T10:00:00.000Z")});
 return {handler,repository,authenticator};
};
const url="https://buildverse.test/api/v1/market/suppliers/supplier-1/offers";
describe("supplier offer draft HTTP API",()=>{
 it("lists suppliers available to the authenticated session only",async()=>{
  const h=harness();
  const response=await h.handler(new Request("https://buildverse.test/api/v1/market/my-suppliers?actorUserId=attacker"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([{id:"supplier-1",legalName:"Supplier GmbH",displayName:"Supplier"}]);
  expect(h.repository.listAuthorizedSuppliers).toHaveBeenCalledWith("session-user");
  const denied=harness(false);
  expect((await denied.handler(new Request("https://buildverse.test/api/v1/market/my-suppliers"))).status).toBe(401);
 });

 it("requires a session and lists only repository-authorized supplier drafts",async()=>{
  const denied=harness(false);expect((await denied.handler(new Request(url))).status).toBe(401);expect(denied.repository.listOffers).not.toHaveBeenCalled();
  const h=harness();expect((await h.handler(new Request(url+"?actorUserId=attacker"))).status).toBe(200);expect(h.repository.listOffers).toHaveBeenCalledWith("supplier-1","session-user");
 });
 it("requires write session, JSON and idempotency before creating a draft",async()=>{
  const h=harness();expect((await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}))).status).toBe(400);
  expect((await h.handler(new Request(url,{method:"POST",headers:{"idempotency-key":"offer-1"},body:JSON.stringify(payload)}))).status).toBe(415);
  expect(h.repository.createDraft).not.toHaveBeenCalled();expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"write");
 });
 it("rejects client identity and unsupported commercial verification fields",async()=>{
  const h=harness();const response=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"offer-2"},body:JSON.stringify({...payload,actorUserId:"attacker",verificationStatus:"supplier_confirmed",publicationStatus:"published"})}));
  expect(response.status).toBe(400);expect(h.repository.createDraft).not.toHaveBeenCalled();
 });
 it("creates an unverified draft with server identity, time and payload digest",async()=>{
  const h=harness();const response=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"offer-3"},body:JSON.stringify(payload)}));
  expect(response.status).toBe(201);expect(h.repository.createDraft).toHaveBeenCalledWith(expect.objectContaining({supplierId:"supplier-1",productId:"product-1",actorUserId:"session-user",idempotencyKey:"offer-3",now:"2026-12-28T10:00:00.000Z",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/)}));
 });
 it("creates an immutable revision through write authentication with server identity and idempotency",async()=>{
  const h=harness();const revision={reason:"Обновление цены и срока действия",sourceType:"manual_quote",sourceReference:"quote-revision-2",validUntil:"2027-01-05T10:00:00.000Z",priceMinor:130000,currency:"EUR",unit:"piece",taxRatePercent:19,taxIncluded:true,availability:"limited",leadTimeDays:5,deliveryRegion:"DE-Hessen",deliveryTerms:null};
  const response=await h.handler(new Request(url+"/offer-1/revisions",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"revision-1"},body:JSON.stringify(revision)}));
  expect(response.status).toBe(201);expect(h.repository.createRevision).toHaveBeenCalledWith(expect.objectContaining({...revision,supplierId:"supplier-1",predecessorOfferId:"offer-1",actorUserId:"session-user",idempotencyKey:"revision-1",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/),now:"2026-12-28T10:00:00.000Z"}));
  expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"write");
 });
 it("rejects unauthenticated, missing idempotency and client-controlled revision fields",async()=>{
  const body={reason:"Обновление",sourceType:"manual_quote",sourceReference:"quote-2",validUntil:"2027-01-05T10:00:00.000Z",priceMinor:130000,currency:"EUR",unit:"piece",taxRatePercent:19,taxIncluded:true,availability:"limited",leadTimeDays:5,deliveryRegion:"DE-Hessen"};
  const denied=harness(false);expect((await denied.handler(new Request(url+"/offer-1/revisions",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"revision-2"},body:JSON.stringify(body)}))).status).toBe(401);
  const h=harness();expect((await h.handler(new Request(url+"/offer-1/revisions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}))).status).toBe(400);
  const invalid=await h.handler(new Request(url+"/offer-1/revisions",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"revision-3"},body:JSON.stringify({...body,actorUserId:"attacker",verificationStatus:"supplier_confirmed"})}));
  expect(invalid.status).toBe(400);expect(h.repository.createRevision).not.toHaveBeenCalled();
 });
 it("confirms an offer only through the session identity and an idempotent explicit attestation",async()=>{
  const h=harness();const response=await h.handler(new Request(url+"/offer-1/confirm",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"confirm-1"},body:"{}"}));
  expect(response.status).toBe(200);expect(h.repository.confirmDraft).toHaveBeenCalledWith(expect.objectContaining({supplierId:"supplier-1",offerId:"offer-1",actorUserId:"session-user",idempotencyKey:"confirm-1",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/),now:"2026-12-28T10:00:00.000Z"}));
  expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"write");
 });
 it("rejects client identity or attestation evidence",async()=>{
  const h=harness();const response=await h.handler(new Request(url+"/offer-1/confirm",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"confirm-2"},body:JSON.stringify({actorUserId:"attacker",verificationStatus:"supplier_confirmed"})}));
  expect(response.status).toBe(400);expect(h.repository.confirmDraft).not.toHaveBeenCalled();
 });
 it("maps expired or revoked authority to 403 and confirmation conflicts to 409",async()=>{
  const h=harness();vi.mocked(h.repository.confirmDraft).mockRejectedValueOnce(new Error("Forbidden: current supplier authority required"));
  expect((await h.handler(new Request(url+"/offer-1/confirm",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"confirm-3"},body:"{}"}))).status).toBe(403);
  vi.mocked(h.repository.confirmDraft).mockRejectedValueOnce(new Error("Supplier offer confirmation conflict"));
  expect((await h.handler(new Request(url+"/offer-1/confirm",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"confirm-4"},body:"{}"}))).status).toBe(409);
 });
 it("publishes only through an explicit idempotent POST and server-derived actor",async()=>{
  const h=harness();const response=await h.handler(new Request(url+"/offer-1/publish",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"publish-1"},body:"{}"}));
  expect(response.status).toBe(200);expect(h.repository.publishDraft).toHaveBeenCalledWith(expect.objectContaining({supplierId:"supplier-1",offerId:"offer-1",actorUserId:"session-user",idempotencyKey:"publish-1",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/),now:"2026-12-28T10:00:00.000Z"}));
  const denied=await h.handler(new Request(url+"/offer-1/publish",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"publish-2"},body:JSON.stringify({publicationStatus:"published",actorUserId:"attacker"})}));
  expect(denied.status).toBe(400);expect(h.repository.publishDraft).toHaveBeenCalledTimes(1);
 });
 it("withdraws a published offer only through explicit idempotent POST and session identity",async()=>{
  const h=harness();const response=await h.handler(new Request(url+"/offer-1/withdraw",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"withdraw-1"},body:"{}"}));
  expect(response.status).toBe(200);expect(h.repository.withdrawPublished).toHaveBeenCalledWith(expect.objectContaining({supplierId:"supplier-1",offerId:"offer-1",actorUserId:"session-user",idempotencyKey:"withdraw-1",payloadSha256:expect.stringMatching(/^[a-f0-9]{64}$/),now:"2026-12-28T10:00:00.000Z"}));
  const denied=await h.handler(new Request(url+"/offer-1/withdraw",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"withdraw-2"},body:JSON.stringify({publicationStatus:"withdrawn",actorUserId:"attacker"})}));
  expect(denied.status).toBe(400);expect(h.repository.withdrawPublished).toHaveBeenCalledTimes(1);
 });
 it("rejects unsupported methods",async()=>{const h=harness();expect((await h.handler(new Request(url,{method:"DELETE"}))).status).toBe(405)});
});
