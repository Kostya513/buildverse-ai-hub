import { createHash } from "node:crypto";
import { z } from "zod";
import type { SupplierOfferRepository } from "@/application/ports/SupplierOfferRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{
  status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private"},
});
const revisionSchema=z.object({reason:z.string().trim().min(1).max(1000),sourceType:z.enum(["supplier_feed","manufacturer_catalog","manual_quote"]),sourceReference:z.string().trim().min(1).max(1000),validUntil:z.string().datetime(),priceMinor:z.number().int().nonnegative().safe(),currency:z.string().regex(/^[A-Z]{3}$/),unit:z.string().trim().min(1).max(40),taxRatePercent:z.number().finite().min(0).max(100).nullable(),taxIncluded:z.boolean(),availability:z.enum(["in_stock","limited","on_order","out_of_stock","unknown"]),leadTimeDays:z.number().int().nonnegative().nullable(),deliveryRegion:z.string().trim().min(1).max(160),deliveryTerms:z.string().trim().max(1000).nullable().optional()}).strict();
const offerSchema=z.object({
  productId:z.string().trim().min(1).max(128),
  sourceType:z.enum(["supplier_feed","manufacturer_catalog","manual_quote"]),
  sourceReference:z.string().trim().min(1).max(1000),
  validUntil:z.string().datetime(),
  priceMinor:z.number().int().nonnegative().safe(),
  currency:z.string().regex(/^[A-Z]{3}$/),
  unit:z.string().trim().min(1).max(40),
  taxRatePercent:z.number().finite().min(0).max(100).nullable(),
  taxIncluded:z.boolean(),
  availability:z.enum(["in_stock","limited","on_order","out_of_stock","unknown"]),
  leadTimeDays:z.number().int().nonnegative().nullable(),
  deliveryRegion:z.string().trim().min(1).max(160),
  deliveryTerms:z.string().trim().max(1000).nullable().optional(),
}).strict();

export const createSupplierOfferRequestHandler=(options:{
  authenticator:BimSessionAuthenticator;repository:SupplierOfferRepository;now?:()=>Date;
})=>async(request:Request):Promise<Response>=>{
  const url=new URL(request.url);
  if(url.pathname==="/api/v1/market/my-suppliers"){
    if(request.method!=="GET")return json({code:"METHOD_NOT_ALLOWED"},405);
    const identity=await options.authenticator.authenticate(request,"read");
    if(!identity?.ownerId)return json({code:"UNAUTHENTICATED"},401);
    try{return json(await options.repository.listAuthorizedSuppliers(identity.ownerId));}
    catch{return json({code:"SUPPLIER_LIST_FAILED"},500);}
  }
  const revisionMatch=url.pathname.match(/^\/api\/v1\/market\/suppliers\/([^/]+)\/offers\/([^/]+)\/revisions$/);
  if(revisionMatch){
    if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
    const identity=await options.authenticator.authenticate(request,"write");if(!identity?.ownerId)return json({code:"UNAUTHENTICATED"},401);
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
    let body:unknown;try{body=await request.json()}catch{return json({code:"SUPPLIER_OFFER_REVISION_INVALID"},400)}
    const parsed=revisionSchema.safeParse(body);if(!parsed.success)return json({code:"SUPPLIER_OFFER_REVISION_INVALID"},400);
    try{
      const data=parsed.data,supplierId=decodeURIComponent(revisionMatch[1]),predecessorOfferId=decodeURIComponent(revisionMatch[2]);
      const canonical={supplierId,predecessorOfferId,...data,deliveryTerms:data.deliveryTerms??null};
      const payloadSha256=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
      const result=await options.repository.createRevision({
        supplierId:canonical.supplierId,predecessorOfferId:canonical.predecessorOfferId,
        reason:data.reason,sourceType:data.sourceType,sourceReference:data.sourceReference,validUntil:data.validUntil,
        priceMinor:data.priceMinor,currency:data.currency,unit:data.unit,taxRatePercent:data.taxRatePercent,
        taxIncluded:data.taxIncluded,availability:data.availability,leadTimeDays:data.leadTimeDays,
        deliveryRegion:data.deliveryRegion,deliveryTerms:data.deliveryTerms??null,
        actorUserId:identity.ownerId,idempotencyKey,payloadSha256,now:(options.now??(()=>new Date()))().toISOString(),
      });
      return json(result,result.replayed?200:201);
    }catch(error){
      const message=error instanceof Error?error.message:"";
      if(message.startsWith("Forbidden:"))return json({code:"FORBIDDEN"},403);
      if(/conflict|already in use/i.test(message))return json({code:"SUPPLIER_OFFER_CONFLICT"},409);
      if(/required|invalid|must match|exceeds/i.test(message))return json({code:"SUPPLIER_OFFER_REVISION_INVALID"},400);
      return json({code:"SUPPLIER_OFFER_REVISION_FAILED"},500);
    }
  }
  const match=url.pathname.match(/^\/api\/v1\/market\/suppliers\/([^/]+)\/offers(?:\/([^/]+)\/(confirm|publish|withdraw))?$/);
  if(!match)return json({code:"SUPPLIER_OFFER_ROUTE_NOT_FOUND"},404);
  const supplierId=decodeURIComponent(match[1]);
  const offerId=match[2]?decodeURIComponent(match[2]):null;
  const action=match[3]??null;
  const write=request.method!=="GET";
  const identity=await options.authenticator.authenticate(request,write?"write":"read");
  if(!identity?.ownerId)return json({code:"UNAUTHENTICATED"},401);
  try{
    if(request.method==="GET"){if(offerId)return json({code:"METHOD_NOT_ALLOWED"},405);return json(await options.repository.listOffers(supplierId,identity.ownerId));}
    if(offerId){
      if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
      if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
      const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";
      if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
      let body:unknown;try{body=await request.json()}catch{return json({code:"SUPPLIER_OFFER_CONFIRMATION_INVALID"},400)}
      const parsed=z.object({}).strict().safeParse(body);
      if(!parsed.success)return json({code:"SUPPLIER_OFFER_CONFIRMATION_INVALID"},400);
      const operation=action==="publish"?"supplier.offer.published":action==="withdraw"?"supplier.offer.withdrawn":"supplier.offer.supplier_confirmed";
      const canonical={supplierId,offerId,action:operation};
      const payloadSha256=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
      const input={supplierId,offerId,actorUserId:identity.ownerId,idempotencyKey,payloadSha256,now:(options.now??(()=>new Date()))().toISOString()};
      const result=action==="publish"?await options.repository.publishDraft(input):action==="withdraw"?await options.repository.withdrawPublished(input):await options.repository.confirmDraft(input);
      return json(result,200);
    }
    if(request.method!=="POST")return json({code:"METHOD_NOT_ALLOWED"},405);
    if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
    const idempotencyKey=request.headers.get("idempotency-key")?.trim()??"";
    if(!idempotencyKey||idempotencyKey.length>128)return json({code:"IDEMPOTENCY_KEY_REQUIRED"},400);
    let payload:unknown;try{payload=await request.json()}catch{return json({code:"SUPPLIER_OFFER_INVALID"},400)}
    const parsed=offerSchema.safeParse(payload);
    if(!parsed.success)return json({code:"SUPPLIER_OFFER_INVALID"},400);
    const data=parsed.data;
    const canonical={
      supplierId,
      productId:data.productId,
      sourceType:data.sourceType,
      sourceReference:data.sourceReference,
      validUntil:data.validUntil,
      priceMinor:data.priceMinor,
      currency:data.currency,
      unit:data.unit,
      taxRatePercent:data.taxRatePercent,
      taxIncluded:data.taxIncluded,
      availability:data.availability,
      leadTimeDays:data.leadTimeDays,
      deliveryRegion:data.deliveryRegion,
      deliveryTerms:data.deliveryTerms??null,
    };
    const payloadSha256=createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
    const result=await options.repository.createDraft({
      supplierId:canonical.supplierId,
      productId:canonical.productId,
      sourceType:canonical.sourceType,
      sourceReference:canonical.sourceReference,
      validUntil:canonical.validUntil,
      priceMinor:canonical.priceMinor,
      currency:canonical.currency,
      unit:canonical.unit,
      taxRatePercent:canonical.taxRatePercent,
      taxIncluded:canonical.taxIncluded,
      availability:canonical.availability,
      leadTimeDays:canonical.leadTimeDays,
      deliveryRegion:canonical.deliveryRegion,
      deliveryTerms:canonical.deliveryTerms,
      actorUserId:identity.ownerId,
      idempotencyKey,
      payloadSha256,
      now:(options.now??(()=>new Date()))().toISOString(),
    });
    return json(result,result.replayed?200:201);
  }catch(error){
    const message=error instanceof Error?error.message:"";
    if(message.startsWith("Forbidden:"))return json({code:"FORBIDDEN"},403);
    if(/not found/i.test(message))return json({code:"SUPPLIER_CATALOGUE_PRODUCT_NOT_FOUND"},404);
    if(/conflict|already in use/i.test(message))return json({code:"SUPPLIER_OFFER_CONFLICT"},409);
    if(/required|invalid|must match|exceeds/i.test(message))return json({code:"SUPPLIER_OFFER_INVALID"},400);
    return json({code:"SUPPLIER_OFFER_FAILED"},500);
  }
};
