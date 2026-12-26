import {createHash,randomUUID} from "node:crypto";
import {z} from "zod";
import type {SupplierOnboardingRepository} from "@/application/ports/SupplierOnboardingRepository";
import type {SupplierOnboardingReviewerAuthorizer} from "./SupplierOnboardingReviewerAuthorizer";
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private",Pragma:"no-cache"}});
const schema=z.object({decision:z.enum(["approve","reject"]),reason:z.string().trim().min(1).max(2000)}).strict();
export interface SupplierOnboardingReviewRequestHandlerOptions{authorizer:SupplierOnboardingReviewerAuthorizer;repository:SupplierOnboardingRepository;now?:()=>Date;createId?:()=>string;}
export const createSupplierOnboardingReviewRequestHandler=(options:SupplierOnboardingReviewRequestHandlerOptions)=>{
 const now=options.now??(()=>new Date()),createId=options.createId??randomUUID;
 return async(request:Request):Promise<Response>=>{
  const match=new URL(request.url).pathname.match(/^\/api\/v1\/market\/supplier-onboarding\/applications\/([^/]+)\/review$/);
  if(!match)return json({code:"SUPPLIER_REVIEW_ROUTE_NOT_FOUND"},404);
  if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
  let reviewer:{reviewerUserId:string}|null;try{reviewer=await options.authorizer.authorize(request);}catch{return json({code:"SUPPLIER_REVIEW_AUTHORIZATION_UNAVAILABLE"},503);}
  if(!reviewer?.reviewerUserId?.trim())return json({code:"SUPPLIER_REVIEW_FORBIDDEN"},403);
  if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
  const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
  let body:unknown;try{body=await request.json();}catch{return json({code:"SUPPLIER_REVIEW_INVALID"},400);}
  const parsed=schema.safeParse(body);if(!parsed.success)return json({code:"SUPPLIER_REVIEW_INVALID"},400);
  const applicationId=decodeURIComponent(match[1]);
  const payloadSha256=createHash("sha256").update(JSON.stringify({applicationId,decision:parsed.data.decision,reason:parsed.data.reason})).digest("hex");
  try{
   const result=await options.repository.review({applicationId,reviewerUserId:reviewer.reviewerUserId,decision:parsed.data.decision,reason:parsed.data.reason,idempotencyKey,payloadSha256,supplierId:createId(),reviewedAt:now().toISOString()});
   return json({...result.application,replayed:result.replayed});
  }catch(error){const message=error instanceof Error?error.message:"";if(/cannot review their own/i.test(message))return json({code:"SUPPLIER_REVIEW_SELF_APPROVAL_FORBIDDEN"},403);if(/conflict|idempotency key/i.test(message))return json({code:"SUPPLIER_REVIEW_CONFLICT"},409);if(/not found/i.test(message))return json({code:"SUPPLIER_APPLICATION_NOT_FOUND"},404);return json({code:"SUPPLIER_REVIEW_UNAVAILABLE"},500);}
 };
};
