import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { BuyerVerificationProviderEventInbox } from "@/application/ports/BuyerVerificationProviderEventInbox";
import { HmacBuyerLegalVerificationWebhookAuthenticator } from "./BuyerLegalVerificationWebhookAuthenticator";

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const eventSchema=z.object({
 eventId:z.string().trim().min(1).max(256),
 eventType:z.enum(["verification.completed","verification.rejected","verification.review_required"]),
 ownerId:z.string().trim().min(1).max(128),projectId:z.string().trim().min(1).max(128),
 profileId:z.string().trim().min(1).max(128),attemptId:z.number().int().positive().safe(),
 evidenceSha256:z.string().regex(/^[a-f0-9]{64}$/),
 evidenceReference:z.string().trim().min(1).max(512),
 verificationMethod:z.string().trim().min(1).max(120),
 providerIdentity:z.string().trim().min(1).max(256),
 occurredAt:z.string().datetime({offset:true}),
 validUntil:z.string().datetime({offset:true}),
}).strict();
export interface BuyerVerificationWebhookProviderConfig { secret:string; providerIdentity:string }

/** Signed server-to-server intake. Accepted events are not themselves verification decisions. */
export const createBuyerVerificationProviderWebhookHandler=(options:{
 inbox:BuyerVerificationProviderEventInbox;
 providers:Readonly<Record<string,BuyerVerificationWebhookProviderConfig>>;
 authenticator?:HmacBuyerLegalVerificationWebhookAuthenticator;
 now?:()=>Date; createId?:()=>string; maxBodyBytes?:number;
})=>{
 const authenticator=options.authenticator??new HmacBuyerLegalVerificationWebhookAuthenticator();
 const now=options.now??(()=>new Date()),createId=options.createId??randomUUID,maxBodyBytes=options.maxBodyBytes??65536;
 return async(request:Request):Promise<Response>=>{
  const match=/^\/api\/v1\/market\/buyer-legal-verification-webhooks\/([^/]+)$/.exec(new URL(request.url).pathname);
  if(!match)return json({code:"BUYER_VERIFICATION_WEBHOOK_NOT_FOUND"},404);
  if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
  let providerId:string;try{providerId=decodeURIComponent(match[1]);}catch{return json({code:"INVALID_PROVIDER_ID"},400);}
  const provider=options.providers[providerId];
  if(!provider||provider.secret.length<32||!provider.providerIdentity.trim())return json({code:"BUYER_VERIFICATION_WEBHOOK_PROVIDER_NOT_CONFIGURED"},503);
  const timestamp=request.headers.get("x-buildverse-timestamp")??"",signature=request.headers.get("x-buildverse-signature")??"";
  let rawBody:string;try{rawBody=await request.text();}catch{return json({code:"INVALID_WEBHOOK_BODY"},400);}
  if(new TextEncoder().encode(rawBody).byteLength>maxBodyBytes)return json({code:"PAYLOAD_TOO_LARGE"},413);
  if(!authenticator.verify({rawBody,timestamp,signature,secret:provider.secret,now:now()}))return json({code:"INVALID_WEBHOOK_SIGNATURE"},401);
  let decoded:unknown;try{decoded=JSON.parse(rawBody);}catch{return json({code:"INVALID_WEBHOOK_BODY"},400);}
  const parsed=eventSchema.safeParse(decoded);
  if(!parsed.success||parsed.data.providerIdentity!==provider.providerIdentity)return json({code:"INVALID_WEBHOOK_EVENT"},400);
  const event=parsed.data,occurred=Date.parse(event.occurredAt);
  const validUntil=Date.parse(event.validUntil);
  if(!Number.isFinite(occurred)||occurred>now().getTime()+300000||!Number.isFinite(validUntil)||validUntil<=now().getTime()||validUntil<=occurred)return json({code:"INVALID_WEBHOOK_EVENT_TIME"},400);
  const payloadSha256=createHash("sha256").update(rawBody,"utf8").digest("hex");
  try{
   const saved=await options.inbox.receive({
    eventRecordId:createId(),providerId,providerEventId:event.eventId,eventType:event.eventType,
    ownerId:event.ownerId,projectId:event.projectId,profileId:event.profileId,attemptId:event.attemptId,
    payloadSha256,evidenceSha256:event.evidenceSha256,evidenceReference:event.evidenceReference,
    verificationMethod:event.verificationMethod,providerIdentity:event.providerIdentity,
    providerOccurredAt:new Date(occurred).toISOString(),validUntil:new Date(validUntil).toISOString(),
   });
   return json({accepted:true,eventRecordId:saved.eventRecordId,replayed:saved.replayed,verificationApplied:false},saved.replayed?200:202);
  }catch(error){
   const message=error instanceof Error?error.message:"";
   if(/conflict/i.test(message))return json({code:"PROVIDER_EVENT_CONFLICT"},409);
   if(/scope does not exist/i.test(message))return json({code:"PROVIDER_EVENT_SCOPE_NOT_FOUND"},404);
   return json({code:"PROVIDER_EVENT_INTAKE_FAILED"},500);
  }
 };
};
