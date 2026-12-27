import { createHash } from "node:crypto";
import { z } from "zod";
import type { SupplierCatalogueRepository } from "@/application/ports/SupplierCatalogueRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{
  status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private"},
});

export const createSupplierCatalogueRequestHandler=(options:{
  authenticator:BimSessionAuthenticator; repository:SupplierCatalogueRepository; now?:()=>Date;
})=>async(request:Request):Promise<Response>=>{
  const url=new URL(request.url);
  const match=url.pathname.match(/^\/api\/v1\/market\/suppliers\/([^/]+)\/catalogue-entries(?:\/([^/]+)(?:\/(publish))?)?$/);
  if(!match)return json({code:"SUPPLIER_CATALOGUE_ROUTE_NOT_FOUND"},404);
  const supplierId=decodeURIComponent(match[1]);
  const entryId=match[2]?decodeURIComponent(match[2]):null;
  const operation=match[3]??null;
  const write=request.method!=="GET";
  const identity=await options.authenticator.authenticate(request,write?"write":"read");
  if(!identity?.ownerId)return json({code:"UNAUTHENTICATED"},401);
  try{
    if(request.method==="GET" && !entryId)return json(await options.repository.listEntries(supplierId,identity.ownerId));
    if(request.method==="POST" && entryId && operation==="publish"){
      if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
      const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";
      if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
      let payload:unknown;try{payload=await request.json();}catch{return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);}
      if(!z.object({}).strict().safeParse(payload).success)return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);
      const canonical={supplierId,entryId,operation:"publish"};
      const payloadSha256=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
      const result=await options.repository.publishDraft({...canonical,actorUserId:identity.ownerId,idempotencyKey,payloadSha256,now:(options.now??(()=>new Date()))().toISOString()});
      return json(result,200);
    }
    if(request.method==="PATCH" && entryId && !operation){
      if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
      const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";
      if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
      let payload:unknown;try{payload=await request.json();}catch{return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);}
      const parsed=z.object({supplierSku:z.string().trim().min(1).max(160).nullable()}).strict().safeParse(payload);
      if(!parsed.success)return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);
      const canonical={supplierId,entryId,supplierSku:parsed.data.supplierSku};
      const payloadSha256=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
      const result=await options.repository.updateDraft({...canonical,actorUserId:identity.ownerId,idempotencyKey,payloadSha256,now:(options.now??(()=>new Date()))().toISOString()});
      return json(result,200);
    }
    if(request.method!=="POST" || entryId || operation)return json({code:"METHOD_NOT_ALLOWED"},405);
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";
    if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
    let payload:unknown;try{payload=await request.json();}catch{return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);}
    const parsed=z.object({
      productId:z.string().trim().min(1).max(128),
      supplierSku:z.string().trim().min(1).max(160).nullable().optional(),
    }).strict().safeParse(payload);
    if(!parsed.success)return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);
    const canonical={supplierId,productId:parsed.data.productId,supplierSku:parsed.data.supplierSku??null};
    const payloadSha256=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
    const result=await options.repository.createDraft({
      ...canonical,actorUserId:identity.ownerId,idempotencyKey,payloadSha256,now:(options.now??(()=>new Date()))().toISOString(),
    });
    return json(result, result.replayed?200:201);
  }catch(error){
    const message=error instanceof Error?error.message:"";
    if(message.startsWith("Forbidden:"))return json({code:"FORBIDDEN"},403);
    if(/Published canonical product not found/i.test(message))return json({code:"CATALOGUE_PRODUCT_NOT_FOUND"},404);
    if(/draft not found/i.test(message))return json({code:"SUPPLIER_CATALOGUE_ENTRY_NOT_FOUND_OR_LOCKED"},409);
    if(/no longer publishable/i.test(message))return json({code:"SUPPLIER_CATALOGUE_PUBLICATION_CONFLICT"},409);
    if(/conflict|already exists|no longer editable/i.test(message))return json({code:"SUPPLIER_CATALOGUE_CONFLICT"},409);
    if(/required|invalid|SKU/i.test(message))return json({code:"SUPPLIER_CATALOGUE_INVALID"},400);
    return json({code:"SUPPLIER_CATALOGUE_FAILED"},500);
  }
};
