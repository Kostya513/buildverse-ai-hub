import { createHash } from "node:crypto";
import { z } from "zod";
import type { SupplierLegalVerificationRepository, SupplierLegalVerificationRevocationAuthorizer } from "@/application/ports/SupplierLegalVerification";
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const schema=z.object({reason:z.string().trim().min(1).max(2000)}).strict();
export const createSupplierLegalVerificationRevocationRequestHandler=(options:{authorizer:SupplierLegalVerificationRevocationAuthorizer;repository:SupplierLegalVerificationRepository;now?:()=>Date})=>{
 const now=options.now??(()=>new Date());
 return async(request:Request):Promise<Response>=>{
  const match=new URL(request.url).pathname.match(/^\/api\/v1\/market\/suppliers\/([^/]+)\/legal-verifications\/([^/]+)\/revoke$/);
  if(!match)return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_ROUTE_NOT_FOUND"},404);
  if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
  let actor:{actorUserId:string}|null;try{actor=await options.authorizer.authorize(request);}catch{return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_AUTH_UNAVAILABLE"},503);}
  if(!actor?.actorUserId?.trim())return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_FORBIDDEN"},403);
  if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
  const key=request.headers.get("idempotency-key")?.trim()??"";if(!key||key.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
  let body:unknown;try{body=await request.json();}catch{return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_INVALID"},400);}
  const parsed=schema.safeParse(body);if(!parsed.success)return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_INVALID"},400);
  let supplierId:string,verificationId:string;try{supplierId=decodeURIComponent(match[1]);verificationId=decodeURIComponent(match[2]);}catch{return json({code:"INVALID_SUPPLIER_LEGAL_VERIFICATION_ID"},400);}
  const revokedAt=now().toISOString();
  const payloadSha256=createHash("sha256").update(JSON.stringify({supplierId,verificationId,reason:parsed.data.reason})).digest("hex");
  try{
   const result=await options.repository.revoke({supplierId,verificationId,actorUserId:actor.actorUserId,reason:parsed.data.reason,idempotencyKey:key,payloadSha256,revokedAt});
   return json({supplierId,...result});
  }catch(error){const message=error instanceof Error?error.message:"";if(/idempotency conflict|already revoked|revocation conflict/i.test(message))return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_CONFLICT"},409);if(/not found/i.test(message))return json({code:"SUPPLIER_LEGAL_VERIFICATION_NOT_FOUND"},404);return json({code:"SUPPLIER_LEGAL_VERIFICATION_REVOCATION_UNAVAILABLE"},503);}
 };
};
