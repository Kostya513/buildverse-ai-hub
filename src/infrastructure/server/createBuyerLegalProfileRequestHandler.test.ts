import {describe,expect,it,vi} from "vitest";
import type {BuyerLegalProfileRepository} from "@/application/ports/BuyerLegalProfileRepository";
import type {BuyerLegalVerificationProvider} from "@/application/ports/BuyerLegalVerificationProvider";
import {createBuyerLegalProfileRequestHandler} from "./createBuyerLegalProfileRequestHandler";
const base="https://buildverse.test/api/v1/market/buyer-legal-profiles?projectId=project-1";
const verificationUrl="https://buildverse.test/api/v1/market/buyer-legal-profiles/profile-1/verify?projectId=project-1";
const profile={profileId:"profile-1",ownerId:"project-owner",projectId:"project-1",revisionNumber:1,countryCode:"DE",legalName:"Example GmbH",registrationIdentifierType:"Handelsregister",registrationIdentifier:"HRB 123456",taxIdentifierType:"USt-IdNr",taxIdentifier:"DE123456789",legalForm:"GmbH",createdBy:"actor-1",createdAt:"2026-12-30T12:00:00.000Z"};
const providerResult={sourceSystem:"trusted-registry",sourceRecordReference:"registry-record-123",verificationMethod:"registry_lookup",result:"verified" as const,evidenceReference:"evidence://sha256/abc",evidenceSha256:"a".repeat(64),verifiedBySystem:"buildverse-verifier-v1",checkedAt:"2026-12-30T12:00:00.000Z",validUntil:"2027-01-30T12:00:00.000Z"};
const harness=(opts:{authenticated?:boolean;provider?:BuyerLegalVerificationProvider;providerResult?:unknown}={})=>{
 const query=vi.fn(async()=>({rows:[{owner_id:"project-owner"}],rowCount:1}));const pool={connect:vi.fn(async()=>({query,release:vi.fn()}))};
 const authenticator={authenticate:vi.fn(async()=>opts.authenticated===false?null:{ownerId:"actor-1"})};
 const repository={
  createProfile:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["createProfile"]>[0])=>({profile:input.profile,replayed:false})),
  listProfiles:vi.fn(async()=>[profile]),
  assertCanManage:vi.fn(async()=>undefined),
  submitVerificationAttemptReview:vi.fn(async (input:Parameters<BuyerLegalProfileRepository["submitVerificationAttemptReview"]>[0])=>({status:"pending_second_approval" as const,reviewId:"review-1",firstReviewerId:input.actorId,secondReviewerId:null,replayed:false})),
  claimVerificationAttempt:vi.fn(async (_input:Parameters<BuyerLegalProfileRepository["claimVerificationAttempt"]>[0]):ReturnType<BuyerLegalProfileRepository["claimVerificationAttempt"]>=>({state:"claimed"})),
  markVerificationAttemptUnknown:vi.fn(async()=>undefined),
  recordVerification:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["recordVerification"]>[0])=>({verificationId:input.verification.verificationId,result:input.verification.result,replayed:false})),
  selectVerifiedProfile:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["selectVerifiedProfile"]>[0])=>({profileId:input.profileId,verificationId:input.verificationId,replayed:false})),
  revokeVerification:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["revokeVerification"]>[0])=>({verificationId:input.verificationId,revoked:true as const,replayed:false})),
 };
 const provider=opts.provider??{verify:vi.fn(async()=> (opts.providerResult??providerResult) as Awaited<ReturnType<BuyerLegalVerificationProvider["verify"]>>)} satisfies BuyerLegalVerificationProvider;
 const handler=createBuyerLegalProfileRequestHandler({authenticator,pool:pool as never,repository:repository as unknown as BuyerLegalProfileRepository,verificationProvider:provider,now:()=>new Date("2026-12-30T12:00:00.000Z"),createId:()=>"verification-1"});
 return {handler,query,authenticator,repository,provider,pool};
};
describe("buyer legal profile API",()=>{
 it("requires a session before listing profiles",async()=>{const h=harness({authenticated:false});const r=await h.handler(new Request(base));expect(r.status).toBe(401);expect(h.repository.listProfiles).not.toHaveBeenCalled();});
 it("creates project-scoped identity and does not accept verification claims",async()=>{
  const h=harness();const identity={countryCode:"de",legalName:"Example GmbH",registrationIdentifierType:"Handelsregister",registrationIdentifier:"HRB 123456",taxIdentifierType:"USt-IdNr",taxIdentifier:"DE123456789",legalForm:"GmbH"};
  const r=await h.handler(new Request(base,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"buyer-create-1"},body:JSON.stringify(identity)}));
  expect(r.status).toBe(201);expect(h.repository.createProfile).toHaveBeenCalledWith(expect.objectContaining({idempotencyKey:"buyer-create-1",profile:expect.objectContaining({ownerId:"project-owner",projectId:"project-1",createdBy:"actor-1",revisionNumber:1,countryCode:"DE"})}));
 });
 it("rejects client-supplied verification status",async()=>{const h=harness();const r=await h.handler(new Request(base,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"buyer-create-2"},body:JSON.stringify({countryCode:"DE",legalName:"Example",registrationIdentifierType:"HRB",registrationIdentifier:"1",verification:{result:"verified"}})}));expect(r.status).toBe(400);});
 it("records only trusted provider output and binds it to the submitted profile",async()=>{
  const h=harness();const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-1"}}));
  expect(r.status).toBe(201);expect(h.repository.claimVerificationAttempt).toHaveBeenCalledOnce();expect(h.provider.verify).toHaveBeenCalledWith(expect.objectContaining({identity:expect.objectContaining({legalName:"Example GmbH"}),idempotencyKey:"verify-1"}));
  expect(h.repository.recordVerification).toHaveBeenCalledWith(expect.objectContaining({ownerId:"project-owner",projectId:"project-1",profileId:"profile-1",actorId:"actor-1",verification:expect.objectContaining({verificationId:"verification-1",result:"verified",profileId:"profile-1"})}));
 });
 it("checks project management permission before calling the verifier",async()=>{const h=harness();h.repository.assertCanManage.mockRejectedValueOnce(new Error("Forbidden: active project owner or admin membership required"));const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-denied"}}));expect(r.status).toBe(403);expect(h.provider.verify).not.toHaveBeenCalled();expect(h.repository.recordVerification).not.toHaveBeenCalled();});
 it("fails closed when the verifier is not configured",async()=>{const h=harness();const handler=createBuyerLegalProfileRequestHandler({authenticator:h.authenticator as never,pool:h.pool as never,repository:h.repository as never,now:()=>new Date()});const r=await handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-2"}}));expect(r.status).toBe(503);expect(h.repository.recordVerification).not.toHaveBeenCalled();});
 it("rejects expired or malformed provider evidence",async()=>{const h=harness({providerResult:{...providerResult,validUntil:"2026-12-30T11:00:00.000Z"}});const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-3"}}));expect(r.status).toBe(502);expect(h.repository.recordVerification).not.toHaveBeenCalled();});
 it("replays a completed attempt without calling the external verifier",async()=>{const h=harness();h.repository.claimVerificationAttempt.mockResolvedValueOnce({state:"completed",verificationId:"verification-saved",result:"verified"});const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-replay"}}));expect(r.status).toBe(200);expect(await r.json()).toMatchObject({verificationId:"verification-saved",replayed:true});expect(h.provider.verify).not.toHaveBeenCalled();});
 it("does not repeat a provider call while an attempt is in progress or quarantined",async()=>{for(const state of ["in_progress","delivery_unknown"] as const){const h=harness();h.repository.claimVerificationAttempt.mockResolvedValueOnce({state});const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-"+state}}));expect(r.status).toBe(409);expect(h.provider.verify).not.toHaveBeenCalled();}});
 it("quarantines provider failures instead of blindly retrying",async()=>{const provider={verify:vi.fn(async()=>{throw new Error("provider timeout");})};const h=harness({provider});const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-timeout"}}));expect(r.status).toBe(500);expect(h.repository.markVerificationAttemptUnknown).toHaveBeenCalledWith(expect.objectContaining({reasonCode:"PROVIDER_CALL_FAILED"}));});
 it("quarantines a successful provider result when durable persistence fails",async()=>{const h=harness();h.repository.recordVerification.mockRejectedValueOnce(new Error("database unavailable"));const r=await h.handler(new Request(verificationUrl,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"verify-persist-failure"}}));expect(r.status).toBe(500);expect(h.repository.markVerificationAttemptUnknown).toHaveBeenCalledWith(expect.objectContaining({reasonCode:"RESULT_PERSISTENCE_FAILED"}));});


 it("opens a two-person review for a quarantined buyer verification attempt",async()=>{
  const h=harness();const response=await h.handler(new Request("https://buildverse.test/api/v1/market/buyer-legal-profiles/profile-1/verification-attempts/12/review?projectId=project-1",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"review-key-1"},body:JSON.stringify({evidenceReference:"case://registry-check/123",evidenceSha256:"a".repeat(64)})}));
  expect(response.status).toBe(201);expect(h.repository.submitVerificationAttemptReview).toHaveBeenCalledWith(expect.objectContaining({attemptId:12,profileId:"profile-1",actorId:"actor-1",evidenceReference:"case://registry-check/123",evidenceSha256:"a".repeat(64)}));
 });
});
