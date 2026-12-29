import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { SupplierRepresentativeAuthorityApprovalRepository, SupplierRepresentativeAuthorityEvidence, SupplierRepresentativeAuthorityProposalProvider } from "@/application/ports/SupplierRepresentativeAuthorityRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const schema=z.object({supplierId:z.string().trim().min(1).max(128),scope:z.enum(["organization_admin","purchase_order_acceptance","contract_signing","banking_payment_admin"])}).strict();
const nonblank=(v:unknown):v is string=>typeof v==="string"&&v.trim().length>0;
const validEvidence=(v:unknown,now:Date):v is Omit<SupplierRepresentativeAuthorityEvidence,"authorityId"|"supplierId"|"representativeUserId"|"scope">=>{
 if(!v||typeof v!=="object")return false;const x=v as Record<string,unknown>;
 if(!["identityVerificationId","supplierLegalVerificationId","sourceSystem","sourceRecordReference","instrumentType","evidenceReference","verificationMethod","verifiedBySystem"].every(k=>nonblank(x[k])))return false;
 if(x.result!=="verified"||typeof x.evidenceSha256!=="string"||!/^[a-f0-9]{64}$/.test(x.evidenceSha256))return false;
 const dates=["checkedAt","effectiveAt","validUntil"].map(k=>typeof x[k]==="string"?Date.parse(x[k] as string):NaN);
 return dates.every(Number.isFinite)&&dates[0]<=now.getTime()&&dates[1]>=dates[0]&&dates[2]>now.getTime()&&dates[2]>dates[1];
};
export const createSupplierRepresentativeAuthorityProposalRequestHandler=(options:{authenticator:BimSessionAuthenticator;provider:SupplierRepresentativeAuthorityProposalProvider;repository:SupplierRepresentativeAuthorityApprovalRepository;now?:()=>Date;createId?:()=>string;approvalTtlMs?:number})=>{
 const now=options.now??(()=>new Date()),createId=options.createId??randomUUID,ttl=options.approvalTtlMs??7*24*60*60*1000;
 return async(request:Request):Promise<Response>=>{
  if(new URL(request.url).pathname!=="/api/v1/market/supplier-authority-proposals")return json({code:"SUPPLIER_AUTHORITY_PROPOSAL_ROUTE_NOT_FOUND"},404);
  if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
  let session;try{session=await options.authenticator.authenticate(request,"write");}catch{return json({code:"AUTHENTICATION_UNAVAILABLE"},503);}
  if(!session?.ownerId)return json({code:"UNAUTHENTICATED"},401);
  if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
  const key=request.headers.get("idempotency-key")?.trim()??"";if(!key||key.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
  let body:unknown;try{body=await request.json();}catch{return json({code:"SUPPLIER_AUTHORITY_PROPOSAL_INVALID"},400);}
  const parsed=schema.safeParse(body);if(!parsed.success)return json({code:"SUPPLIER_AUTHORITY_PROPOSAL_INVALID"},400);
  const operation={supplierId:parsed.data.supplierId,scope:parsed.data.scope,representativeUserId:session.ownerId};
  const payloadSha256=createHash("sha256").update(JSON.stringify(operation)).digest("hex");
  try{const replay=await options.repository.findProposalByIdempotency({proposerUserId:session.ownerId,idempotencyKey:key,payloadSha256});if(replay)return json({...replay,replayed:true},200);}
  catch(error){return json({code:/idempotency conflict/i.test(error instanceof Error?error.message:"")?"SUPPLIER_AUTHORITY_PROPOSAL_CONFLICT":"SUPPLIER_AUTHORITY_PROPOSAL_UNAVAILABLE"},/idempotency conflict/i.test(error instanceof Error?error.message:"")?409:503);}
  const current=now();if(!Number.isFinite(current.getTime())||!Number.isFinite(ttl)||ttl<=0)return json({code:"SUPPLIER_AUTHORITY_PROPOSAL_UNAVAILABLE"},503);
  const authorityId=createId();
  // Stable request ID makes simultaneous retries with the same actor/key converge on one durable proposal.
  const requestId=createHash("sha256").update(session.ownerId+":"+key).digest("hex");
  let proof;try{proof=await options.provider.verify({...operation,authorityId,signal:request.signal});}catch{return json({code:"SUPPLIER_AUTHORITY_VERIFICATION_UNAVAILABLE"},503);}
  if(!validEvidence(proof,current))return json({code:"SUPPLIER_AUTHORITY_VERIFIER_INVALID_RESPONSE"},502);
  const evidence:SupplierRepresentativeAuthorityEvidence={...proof,...operation,authorityId};
  try{const result=await options.repository.proposeHighImpact({requestId,evidence,proposerUserId:session.ownerId,idempotencyKey:key,payloadSha256,now:current.toISOString(),expiresAt:new Date(current.getTime()+ttl).toISOString()});return json(result,result.replayed?200:201);}
  catch(error){const conflict=/idempotency conflict|conflict/i.test(error instanceof Error?error.message:"");return json({code:conflict?"SUPPLIER_AUTHORITY_PROPOSAL_CONFLICT":"SUPPLIER_AUTHORITY_PROPOSAL_UNAVAILABLE"},conflict?409:503);}
 };
};
