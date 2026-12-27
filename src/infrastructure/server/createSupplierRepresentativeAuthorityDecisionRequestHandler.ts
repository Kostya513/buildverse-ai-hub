import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { SupplierRepresentativeAuthorityApprovalRepository } from "@/application/ports/SupplierRepresentativeAuthorityRepository";
import type { SupplierRepresentativeAuthorityReviewerAuthorizer } from "./SupplierRepresentativeAuthorityReviewerAuthorizer";
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const schema=z.object({decision:z.enum(["approve","reject"]),reason:z.string().trim().min(1).max(2000)}).strict();
export const createSupplierRepresentativeAuthorityDecisionRequestHandler=(options:{authorizer:SupplierRepresentativeAuthorityReviewerAuthorizer;repository:SupplierRepresentativeAuthorityApprovalRepository;now?:()=>Date})=>{
 const now=options.now??(()=>new Date());
 return async(request:Request):Promise<Response>=>{
  const match=new URL(request.url).pathname.match(/^\\/api\\/v1\\/market\\/supplier-authority-approvals\\/([^/]+)\\/decision$/);
  if(!match)return json({code:"SUPPLIER_AUTHORITY_DECISION_ROUTE_NOT_FOUND"},404);
  if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
  let reviewer:{reviewerUserId:string}|null;try{reviewer=await options.authorizer.authorize(request);}catch{return json({code:"SUPPLIER_AUTHORITY_REVIEW_AUTHORIZATION_UNAVAILABLE"},503);}
  if(!reviewer?.reviewerUserId?.trim())return json({code:"SUPPLIER_AUTHORITY_REVIEW_FORBIDDEN"},403);
  if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
  const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
  let body:unknown;try{body=await request.json();}catch{return json({code:"SUPPLIER_AUTHORITY_DECISION_INVALID"},400);}
  const parsed=schema.safeParse(body);if(!parsed.success)return json({code:"SUPPLIER_AUTHORITY_DECISION_INVALID"},400);
  let requestId:string;try{requestId=decodeURIComponent(match[1]);}catch{return json({code:"SUPPLIER_AUTHORITY_DECISION_INVALID"},400);}
  const payloadSha256=createHash("sha256").update(JSON.stringify({requestId,decision:parsed.data.decision,reason:parsed.data.reason})).digest("hex");
  try{
   const result=await options.repository.decideHighImpact({requestId,approverUserId:reviewer.reviewerUserId,decision:parsed.data.decision,reason:parsed.data.reason,idempotencyKey,payloadSha256,now:now().toISOString()});
   return json(result,result.replayed?200:201);
  }catch(error){const message=error instanceof Error?error.message:"";
   if(/cannot be self-approved|subject cannot approve/i.test(message))return json({code:"SUPPLIER_AUTHORITY_SELF_APPROVAL_FORBIDDEN"},403);
   if(/not found/i.test(message))return json({code:"SUPPLIER_AUTHORITY_APPROVAL_NOT_FOUND"},404);
   if(/conflict|no longer pending|expired/i.test(message))return json({code:"SUPPLIER_AUTHORITY_DECISION_CONFLICT"},409);
   return json({code:"SUPPLIER_AUTHORITY_DECISION_UNAVAILABLE"},503);
  }
 };
};
