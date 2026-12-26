import { createHash, randomUUID } from "node:crypto";
import type { SupplierLegalVerificationAuthorizer, SupplierLegalVerificationProvider, SupplierLegalVerificationRepository } from "@/application/ports/SupplierLegalVerification";
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const validResult=(v:unknown):v is import("@/application/ports/SupplierLegalVerification").SupplierLegalVerificationResult=>{
 if(!v||typeof v!=="object")return false;const x=v as Record<string,unknown>;
 return ["sourceSystem","sourceRecordReference","verificationMethod","evidenceReference","verifiedBySystem"].every(k=>typeof x[k]==="string"&&String(x[k]).trim().length>0) &&
 typeof x.evidenceSha256==="string"&&/^[a-f0-9]{64}$/.test(x.evidenceSha256) &&
 ["verified","not_verified","review_required"].includes(String(x.result)) &&
 typeof x.checkedAt==="string"&&Number.isFinite(Date.parse(x.checkedAt))&&
 typeof x.validUntil==="string"&&Number.isFinite(Date.parse(x.validUntil))&&Date.parse(x.validUntil)>Date.parse(x.checkedAt);
};
export const createSupplierLegalVerificationRequestHandler=(options:{
 authorizer:SupplierLegalVerificationAuthorizer;provider:SupplierLegalVerificationProvider;
 repository:SupplierLegalVerificationRepository;createId?:()=>string;
})=>{
 const createId=options.createId??randomUUID;
 return async(request:Request):Promise<Response>=>{
  const match=new URL(request.url).pathname.match(/^\/api\/v1\/market\/suppliers\/([^/]+)\/legal-verification$/);
  if(!match)return json({code:"SUPPLIER_LEGAL_VERIFICATION_ROUTE_NOT_FOUND"},404);
  if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
  let actor:{actorUserId:string}|null;try{actor=await options.authorizer.authorize(request);}catch{return json({code:"SUPPLIER_LEGAL_VERIFICATION_AUTH_UNAVAILABLE"},503);}
  if(!actor?.actorUserId?.trim())return json({code:"SUPPLIER_LEGAL_VERIFICATION_FORBIDDEN"},403);
  const key=request.headers.get("idempotency-key")?.trim()??"";
  if(!key||key.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
  let supplierId:string;
  try { supplierId=decodeURIComponent(match[1]); } catch { return json({code:"INVALID_SUPPLIER_ID"},400); }
  try{
   const identity=await options.repository.getIdentity(supplierId);
   if(!identity)return json({code:"SUPPLIER_NOT_FOUND"},404);
   // Fingerprint the requested operation, not the provider's time-varying response.
   const payloadSha256=createHash("sha256").update(JSON.stringify({supplierId,identity})).digest("hex");
   const replay=await options.repository.findByIdempotency({actorUserId:actor.actorUserId,supplierId,idempotencyKey:key,payloadSha256});
   if(replay)return json({supplierId,...replay,replayed:true},200);
   const result=await options.provider.verify(identity);
   if(!validResult(result))return json({code:"SUPPLIER_LEGAL_VERIFIER_INVALID_RESPONSE"},502);
   if(Date.parse(result.checkedAt)>Date.now()+300000)return json({code:"SUPPLIER_LEGAL_VERIFIER_INVALID_RESPONSE"},502);
   const saved=await options.repository.record({...result,supplierId,expectedIdentity:identity,actorUserId:actor.actorUserId,
    verificationId:createId(),idempotencyKey:key,payloadSha256});
   return json({supplierId,...saved},saved.replayed?200:201);
  }catch(error){
   const message=error instanceof Error?error.message:"";
   if(/idempotency conflict|identity changed/i.test(message))return json({code:"SUPPLIER_LEGAL_VERIFICATION_CONFLICT"},409);
   if(/not found/i.test(message))return json({code:"SUPPLIER_NOT_FOUND"},404);
   return json({code:"SUPPLIER_LEGAL_VERIFICATION_UNAVAILABLE"},503);
  }
 };
};
