import {createHmac} from "node:crypto";
import {describe,expect,it,vi} from "vitest";
import type {BuyerVerificationProviderEventInbox} from "@/application/ports/BuyerVerificationProviderEventInbox";
import {createBuyerVerificationProviderWebhookHandler} from "./createBuyerVerificationProviderWebhookHandler";
const secret="trusted-provider-webhook-secret-with-at-least-32-bytes",timestamp="1798632000",now=new Date(Number(timestamp)*1000);
const body=JSON.stringify({eventId:"event-1",eventType:"verification.completed",ownerId:"owner-1",projectId:"project-1",profileId:"profile-1",attemptId:12,evidenceSha256:"a".repeat(64),evidenceReference:"case://registry/123",verificationMethod:"registry_lookup",providerIdentity:"trusted-registry-eu",occurredAt:now.toISOString(),validUntil:new Date(now.getTime()+86400000).toISOString()});
const sign=(raw:string)=>"sha256="+createHmac("sha256",secret).update(timestamp).update(".").update(raw).digest("hex");
const harness=()=>{
 const inbox={receive:vi.fn(async(input:Parameters<BuyerVerificationProviderEventInbox["receive"]>[0])=>({eventRecordId:input.eventRecordId,replayed:false}))};
 const handler=createBuyerVerificationProviderWebhookHandler({inbox:inbox as never,providers:{"registry-eu":{secret,providerIdentity:"trusted-registry-eu"}},now:()=>now,createId:()=>"event-record-1"});
 const request=(raw=body,headers:Record<string,string>={})=>new Request("https://buildverse.test/api/v1/market/buyer-legal-verification-webhooks/registry-eu",{method:"POST",headers:{"x-buildverse-timestamp":timestamp,"x-buildverse-signature":sign(raw),...headers},body:raw});
 return {handler,inbox,request};
};
describe("buyer verification provider webhook intake",()=>{
 it("authenticates raw bytes and records without applying a verification",async()=>{const h=harness(),r=await h.handler(h.request());expect(r.status).toBe(202);await expect(r.json()).resolves.toMatchObject({accepted:true,replayed:false,verificationApplied:false});expect(h.inbox.receive).toHaveBeenCalledWith(expect.objectContaining({providerId:"registry-eu",providerEventId:"event-1",attemptId:12}));});
 it("rejects invalid signatures before inbox access",async()=>{const h=harness(),r=await h.handler(h.request(body,{"x-buildverse-signature":"sha256="+"0".repeat(64)}));expect(r.status).toBe(401);expect(h.inbox.receive).not.toHaveBeenCalled();});
 it("rejects provider identity spoofing despite a valid signature",async()=>{const h=harness(),forged=JSON.stringify({...JSON.parse(body),providerIdentity:"attacker"}),r=await h.handler(h.request(forged));expect(r.status).toBe(400);expect(h.inbox.receive).not.toHaveBeenCalled();});
 it("rejects future-dated events",async()=>{const h=harness(),future=JSON.stringify({...JSON.parse(body),occurredAt:new Date(now.getTime()+600000).toISOString()}),r=await h.handler(h.request(future));expect(r.status).toBe(400);expect(h.inbox.receive).not.toHaveBeenCalled();});
 it("maps reused event ID with changed payload to conflict",async()=>{const h=harness();h.inbox.receive.mockRejectedValueOnce(new Error("Provider event idempotency conflict"));expect((await h.handler(h.request())).status).toBe(409);});
 it("fails closed when provider config is absent",async()=>{const h=harness(),handler=createBuyerVerificationProviderWebhookHandler({inbox:h.inbox as never,providers:{},now:()=>now});expect((await handler(h.request())).status).toBe(503);expect(h.inbox.receive).not.toHaveBeenCalled();});
});
