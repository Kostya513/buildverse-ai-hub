import {describe,expect,it,vi} from "vitest";
import type {BuyerLegalProfileRepository} from "@/application/ports/BuyerLegalProfileRepository";
import {createBuyerLegalProfileRequestHandler} from "./createBuyerLegalProfileRequestHandler";

const url="https://buildverse.test/api/v1/market/buyer-legal-profiles?projectId=project-1";
const harness=(authenticated=true)=>{
 const query=vi.fn(async()=>({rows:[{owner_id:"project-owner"}],rowCount:1}));
 const pool={connect:vi.fn(async()=>({query,release:vi.fn()}))};
 const authenticator={authenticate:vi.fn(async(_request:Request,_intent:"read"|"write")=>authenticated?{ownerId:"session-actor"}:null)};
 const repository={
  createProfile:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["createProfile"]>[0])=>({profile:input.profile,replayed:false})),
  listProfiles:vi.fn(async()=>[]),
  selectVerifiedProfile:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["selectVerifiedProfile"]>[0])=>({profileId:input.profileId,verificationId:input.verificationId,replayed:false})),
  revokeVerification:vi.fn(async(input:Parameters<BuyerLegalProfileRepository["revokeVerification"]>[0])=>({verificationId:input.verificationId,revoked:true as const,replayed:false})),
  recordVerification:vi.fn(),
 };
 const handler=createBuyerLegalProfileRequestHandler({authenticator,pool:pool as never,repository:repository as unknown as BuyerLegalProfileRepository,now:()=>new Date("2026-12-30T12:00:00.000Z"),createId:()=>"profile-new"});
 return {handler,query,authenticator,repository};
};
const identity={countryCode:"de",legalName:"Example GmbH",registrationIdentifierType:"Handelsregister",registrationIdentifier:"HRB 123456",taxIdentifierType:"USt-IdNr",taxIdentifier:"DE123456789",legalForm:"GmbH"};
describe("buyer legal profile API",()=>{
 it("requires a session before listing profiles",async()=>{
  const h=harness(false);const response=await h.handler(new Request(url));
  expect(response.status).toBe(401);expect(h.repository.listProfiles).not.toHaveBeenCalled();
 });
 it("creates a project-scoped legal identity from server session and does not accept verification claims",async()=>{
  const h=harness();const response=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"buyer-create-1"},body:JSON.stringify(identity)}));
  expect(response.status).toBe(201);
  expect(h.query).toHaveBeenCalledWith("SELECT p.owner_id FROM buildverse_projects p WHERE p.id=$1 LIMIT 1",["project-1"]);
  expect(h.repository.createProfile).toHaveBeenCalledWith(expect.objectContaining({idempotencyKey:"buyer-create-1",profile:expect.objectContaining({ownerId:"project-owner",projectId:"project-1",createdBy:"session-actor",revisionNumber:1,countryCode:"DE"})}));
  expect(h.repository.recordVerification).not.toHaveBeenCalled();
  await expect(response.json()).resolves.toMatchObject({verificationRequired:true,replayed:false});
 });
 it("rejects client-supplied verification status and unknown fields",async()=>{
  const h=harness();const response=await h.handler(new Request(url,{method:"POST",headers:{"content-type":"application/json","idempotency-key":"buyer-create-2"},body:JSON.stringify({...identity,verification:{result:"verified"}})}));
  expect(response.status).toBe(400);expect(h.repository.createProfile).not.toHaveBeenCalled();
 });
 it("selects only by a referenced persisted verification and derives actor from session",async()=>{
  const h=harness();const response=await h.handler(new Request("https://buildverse.test/api/v1/market/buyer-legal-profiles/profile-1/select?projectId=project-1",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"buyer-select-1"},body:JSON.stringify({verificationId:"verification-1"})}));
  expect(response.status).toBe(201);expect(h.repository.selectVerifiedProfile).toHaveBeenCalledWith(expect.objectContaining({ownerId:"project-owner",actorId:"session-actor",profileId:"profile-1",verificationId:"verification-1"}));
 });
 it("revokes verification with a required reason and idempotency key",async()=>{
  const h=harness();const response=await h.handler(new Request("https://buildverse.test/api/v1/market/buyer-legal-profiles/profile-1/verifications/verification-1/revoke?projectId=project-1",{method:"POST",headers:{"content-type":"application/json","idempotency-key":"buyer-revoke-1"},body:JSON.stringify({reason:"Evidence withdrawn"})}));
  expect(response.status).toBe(201);expect(h.repository.revokeVerification).toHaveBeenCalledWith(expect.objectContaining({ownerId:"project-owner",actorId:"session-actor",profileId:"profile-1",verificationId:"verification-1",reason:"Evidence withdrawn"}));
 });
});
