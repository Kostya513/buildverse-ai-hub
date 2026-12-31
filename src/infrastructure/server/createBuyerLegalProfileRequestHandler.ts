import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { BuyerLegalProfileRepository } from "@/application/ports/BuyerLegalProfileRepository";
import type { BuyerLegalVerificationProvider } from "@/application/ports/BuyerLegalVerificationProvider";
import { createBuyerLegalProfile, type BuyerLegalProfileIdentity, type BuyerLegalProfileVerification } from "@/domain/market/BuyerLegalProfile";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const identitySchema=z.object({countryCode:z.string().trim().length(2),legalName:z.string().trim().min(1).max(300),registrationIdentifierType:z.string().trim().min(1).max(80),registrationIdentifier:z.string().trim().min(1).max(160),taxIdentifierType:z.string().trim().max(80).optional().nullable(),taxIdentifier:z.string().trim().max(160).optional().nullable(),legalForm:z.string().trim().max(120).optional().nullable()}).strict();
const selectionSchema=z.object({verificationId:z.string().trim().min(1).max(128)}).strict();
const revocationSchema=z.object({reason:z.string().trim().min(1).max(1000)}).strict();
const validProviderResult=(v:unknown):v is Omit<BuyerLegalProfileVerification,"verificationId"|"profileId">=>{
 if(!v||typeof v!=="object")return false;const x=v as Record<string,unknown>;
 return ["sourceSystem","sourceRecordReference","verificationMethod","evidenceReference","verifiedBySystem"].every(k=>typeof x[k]==="string"&&String(x[k]).trim().length>0)&&typeof x.evidenceSha256==="string"&&/^[a-f0-9]{64}$/.test(x.evidenceSha256)&&["verified","not_verified","review_required"].includes(String(x.result))&&typeof x.checkedAt==="string"&&Number.isFinite(Date.parse(x.checkedAt))&&typeof x.validUntil==="string"&&Number.isFinite(Date.parse(x.validUntil))&&Date.parse(x.validUntil)>Date.parse(x.checkedAt);
};
/** Buyer identity API. Verification is exclusively sourced from an injected trusted server provider. */
export const createBuyerLegalProfileRequestHandler=(options:{authenticator:BimSessionAuthenticator;pool:BimSqlPool;repository:BuyerLegalProfileRepository;verificationProvider?:BuyerLegalVerificationProvider;now?:()=>Date;createId?:()=>string})=>{
 const now=options.now??(()=>new Date()),createId=options.createId??randomUUID;
 return async(request:Request):Promise<Response>=>{
  const url=new URL(request.url),path=url.pathname,collection="/api/v1/market/buyer-legal-profiles";
  const tail=path.startsWith(collection+"/")?path.slice(collection.length+1).split("/"):[];
  const selectMatch=tail.length===2&&tail[1]==="select"?tail:null,revokeMatch=tail.length===4&&tail[1]==="verifications"&&tail[3]==="revoke"?tail:null,verifyMatch=tail.length===2&&tail[1]==="verify"?tail:null;
  if(path!==collection&&!selectMatch&&!revokeMatch&&!verifyMatch&&!(tail.length===4&&tail[1]==="verification-attempts"&&tail[3]==="review"))return json({code:"BUYER_LEGAL_PROFILE_ROUTE_NOT_FOUND"},404);
  if(!["GET","POST"].includes(request.method))return json({code:"METHOD_NOT_ALLOWED"},405);
  const write=request.method==="POST",session=await options.authenticator.authenticate(request,write?"write":"read");
  if(!session?.ownerId)return json({code:"UNAUTHENTICATED"},401);
  const projectId=url.searchParams.get("projectId")?.trim()??"";if(!projectId||projectId.length>128)return json({code:"MARKET_PROJECT_REQUIRED"},400);
  const key=request.headers.get("idempotency-key")?.trim()??"";if(write&&(!key||key.length>128))return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
  try{
   const client=await options.pool.connect();let ownerId:string|null=null;
   try{const project=await client.query<{owner_id:string}>("SELECT p.owner_id FROM buildverse_projects p WHERE p.id=$1 LIMIT 1",[projectId]);ownerId=project.rows[0]?.owner_id??null;}finally{client.release();}
   if(!ownerId)return json({code:"MARKET_PROJECT_NOT_FOUND"},404);
      if(tail.length===4&&tail[1]==="verification-attempts"&&tail[3]==="review"&&request.method==="POST"){
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    let profileId:string;try{profileId=decodeURIComponent(tail[0]);}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    const attemptId=Number(tail[2]);
    if(!profileId.trim()||profileId.length>128||!Number.isSafeInteger(attemptId)||attemptId<1)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    let body:unknown;try{body=await request.json();}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    const parsed=z.object({evidenceReference:z.string().trim().min(1).max(256),evidenceSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict().safeParse(body);
    if(!parsed.success)return json({code:"BUYER_LEGAL_REVIEW_INVALID"},400);
    const payloadSha256=createHash("sha256").update(JSON.stringify({ownerId,projectId,profileId,attemptId,evidenceReference:parsed.data.evidenceReference,evidenceSha256:parsed.data.evidenceSha256})).digest("hex");
    const result=await options.repository.submitVerificationAttemptReview({ownerId,projectId,profileId,attemptId,actorId:session.ownerId,evidenceReference:parsed.data.evidenceReference,evidenceSha256:parsed.data.evidenceSha256,idempotencyKey:key,payloadSha256,occurredAt:now().toISOString()});
    return json({review:result},result.replayed?200:201);
   }
   if(path===collection&&request.method==="GET")return json({profiles:await options.repository.listProfiles({ownerId,projectId,actorId:session.ownerId})});
   if(path===collection&&request.method==="POST"){
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    let body:unknown;try{body=await request.json();}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    const parsed=identitySchema.safeParse(body);if(!parsed.success)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    const normalized:BuyerLegalProfileIdentity={...parsed.data,countryCode:parsed.data.countryCode.toUpperCase()} as BuyerLegalProfileIdentity;
    const payloadSha256=createHash("sha256").update(JSON.stringify({ownerId,projectId,identity:normalized})).digest("hex");
    const profile=createBuyerLegalProfile({profileId:createId(),ownerId,projectId,revisionNumber:1,identity:normalized,createdBy:session.ownerId,createdAt:now().toISOString()});
    const saved=await options.repository.createProfile({profile,idempotencyKey:key,payloadSha256});
    return json({profile:saved.profile,replayed:saved.replayed,verificationRequired:true},saved.replayed?200:201);
   }
   if(verifyMatch&&request.method==="POST"){
    if(!options.verificationProvider)return json({code:"BUYER_LEGAL_VERIFIER_NOT_CONFIGURED"},503);
    let profileId:string;try{profileId=decodeURIComponent(verifyMatch[0]);}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    if(!profileId.trim()||profileId.length>128)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    const profiles=await options.repository.listProfiles({ownerId,projectId,actorId:session.ownerId}),profile=profiles.find(item=>item.profileId===profileId);
    if(!profile)return json({code:"BUYER_LEGAL_PROFILE_NOT_FOUND"},404);
    await options.repository.assertCanManage({ownerId,projectId,actorId:session.ownerId});
    const identity:BuyerLegalProfileIdentity={countryCode:profile.countryCode,legalName:profile.legalName,registrationIdentifierType:profile.registrationIdentifierType,registrationIdentifier:profile.registrationIdentifier,taxIdentifierType:profile.taxIdentifierType,taxIdentifier:profile.taxIdentifier,legalForm:profile.legalForm};
    const requestFingerprint=createHash("sha256").update(JSON.stringify({ownerId,projectId,profileId,identity})).digest("hex");
    const payloadSha256=createHash("sha256").update(JSON.stringify({requestFingerprint,idempotencyKey:key})).digest("hex");
    const attempt=await options.repository.claimVerificationAttempt({ownerId,projectId,profileId,actorId:session.ownerId,idempotencyKey:key,payloadSha256});
    if(attempt.state==="completed")return json({verificationId:attempt.verificationId,result:attempt.result,replayed:true},200);
    if(attempt.state==="in_progress")return json({code:"BUYER_LEGAL_VERIFICATION_IN_PROGRESS",retryable:false},409);
    if(attempt.state==="delivery_unknown")return json({code:"BUYER_LEGAL_VERIFICATION_OUTCOME_UNKNOWN",retryable:false},409);
    let result:unknown;
    try {
     result=await options.verificationProvider.verify({identity,idempotencyKey:key});
     if(!validProviderResult(result)||Date.parse(result.checkedAt)>now().getTime()+300000||Date.parse(result.validUntil)<=now().getTime()) {
      await options.repository.markVerificationAttemptUnknown({ownerId,projectId,profileId,actorId:session.ownerId,idempotencyKey:key,payloadSha256,reasonCode:"INVALID_PROVIDER_RESPONSE"});
      return json({code:"BUYER_LEGAL_VERIFIER_INVALID_RESPONSE",outcome:"delivery_unknown"},502);
     }
    } catch(error) {
     await options.repository.markVerificationAttemptUnknown({ownerId,projectId,profileId,actorId:session.ownerId,idempotencyKey:key,payloadSha256,reasonCode:"PROVIDER_CALL_FAILED"});
     throw error;
    }
    const verification:BuyerLegalProfileVerification={...(result as Omit<BuyerLegalProfileVerification,"verificationId"|"profileId">),verificationId:createId(),profileId};
    try {
     const saved=await options.repository.recordVerification({ownerId,projectId,profileId,verification,actorId:session.ownerId,idempotencyKey:key,payloadSha256});
     return json({verificationId:saved.verificationId,result:saved.result,replayed:saved.replayed},saved.replayed?200:201);
    } catch(error) {
     // The provider may already have completed; preserve the attempt as uncertain and never resend blindly.
     await options.repository.markVerificationAttemptUnknown({ownerId,projectId,profileId,actorId:session.ownerId,idempotencyKey:key,payloadSha256,reasonCode:"RESULT_PERSISTENCE_FAILED"});
     throw error;
    }
   }
   if(selectMatch&&request.method==="POST"){
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    let profileId:string;try{profileId=decodeURIComponent(selectMatch[0]);}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    if(!profileId.trim()||profileId.length>128)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    let body:unknown;try{body=await request.json();}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    const parsed=selectionSchema.safeParse(body);if(!parsed.success)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    const selectedAt=now().toISOString(),payloadSha256=createHash("sha256").update(JSON.stringify({ownerId,projectId,profileId,verificationId:parsed.data.verificationId})).digest("hex");
    const result=await options.repository.selectVerifiedProfile({ownerId,projectId,profileId,verificationId:parsed.data.verificationId,actorId:session.ownerId,selectedAt,idempotencyKey:key,payloadSha256});
    return json({selection:result},result.replayed?200:201);
   }
   if(revokeMatch&&request.method==="POST"){
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    let profileId:string,verificationId:string;try{profileId=decodeURIComponent(revokeMatch[0]);verificationId=decodeURIComponent(revokeMatch[2]);}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    if(!profileId.trim()||profileId.length>128||!verificationId.trim()||verificationId.length>128)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    let body:unknown;try{body=await request.json();}catch{return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);}
    const parsed=revocationSchema.safeParse(body);if(!parsed.success)return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
    const revokedAt=now().toISOString(),payloadSha256=createHash("sha256").update(JSON.stringify({ownerId,projectId,profileId,verificationId,reason:parsed.data.reason})).digest("hex");
    const result=await options.repository.revokeVerification({ownerId,projectId,profileId,verificationId,actorId:session.ownerId,reason:parsed.data.reason,revokedAt,idempotencyKey:key,payloadSha256});
    return json({revocation:result},result.replayed?200:201);
   }
   return json({code:"METHOD_NOT_ALLOWED"},405);
  }catch(error){
   const message=error instanceof Error?error.message:"";
   if(/Forbidden|not authorized|permission denied/i.test(message))return json({code:"FORBIDDEN"},403);
   if(/idempotency|conflict|already exists|duplicate/i.test(message))return json({code:"BUYER_LEGAL_PROFILE_CONFLICT"},409);
   if(/not found/i.test(message))return json({code:"BUYER_LEGAL_PROFILE_NOT_FOUND"},404);
   if(/invalid|required|verified|revoked|validity/i.test(message))return json({code:"BUYER_LEGAL_PROFILE_INVALID"},400);
   return json({code:"BUYER_LEGAL_PROFILE_OPERATION_FAILED"},500);
  }
 };
};
