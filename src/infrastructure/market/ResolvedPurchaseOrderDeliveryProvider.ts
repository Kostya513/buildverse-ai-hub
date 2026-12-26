import type { PurchaseOrderDeliveryProvider, PurchaseOrderDeliveryResult, PurchaseOrderDispatchReceipt } from "@/application/ports/PurchaseOrderDispatchWorker";
import type { ProcurementDispatchChannel, VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
type Abortable<T>={aborted:true}|{aborted:false;value:T};
const awaitWithAbort=async<T>(operation:Promise<T>,signal?:AbortSignal):Promise<Abortable<T>>=>{
 if(!signal)return{aborted:false,value:await operation};if(signal.aborted)return{aborted:true};
 let listener:(()=>void)|undefined;
 const aborted=new Promise<Abortable<T>>(resolve=>{listener=()=>resolve({aborted:true});signal.addEventListener("abort",listener,{once:true});});
 try{return await Promise.race([operation.then(value=>({aborted:false as const,value})),aborted]);}
 finally{if(listener)signal.removeEventListener("abort",listener);}
};
export interface PurchaseOrderProviderCredentialResolver{
 resolve(input:{ownerId:string;projectId:string;supplierId:string;routeId:string;channel:ProcurementDispatchChannel;providerConfigRef:string;signal?:AbortSignal}):Promise<Readonly<Record<string,string>>|null>;
}
/** Sends an order and returns raw response data; it does not assert authenticity. */
export interface PurchaseOrderProviderTransport{
 send(input:{dispatchId:string;idempotencyKey:string;ownerId:string;projectId:string;supplierId:string;route:VerifiedSupplierDeliveryRoute;orderSnapshot:PurchaseOrder;credentials:Readonly<Record<string,string>>;signal?:AbortSignal}):Promise<unknown>;
}
/** Authenticates raw responses using the actual supplier/channel protocol. */
export interface PurchaseOrderProviderReceiptVerifier{
 verify(input:{response:unknown;dispatchId:string;idempotencyKey:string;route:VerifiedSupplierDeliveryRoute;orderSnapshot:PurchaseOrder;signal?:AbortSignal}):Promise<PurchaseOrderDeliveryResult>;
}
const verifiedReceipt=(v:unknown,c:ProcurementDispatchChannel,expectedIdentity:string):v is PurchaseOrderDispatchReceipt=>{
 if(!v||typeof v!=="object")return false;const r=v as Record<string,unknown>;
 return typeof r.providerMessageId==="string"&&!!r.providerMessageId.trim()&&typeof r.acceptedAt==="string"&&Number.isFinite(Date.parse(r.acceptedAt))&&r.channel===c&&
 typeof r.providerIdentity==="string"&&r.providerIdentity.trim()===expectedIdentity&&typeof r.verificationMethod==="string"&&!!r.verificationMethod.trim()&&
 typeof r.evidenceReference==="string"&&!!r.evidenceReference.trim()&&typeof r.verifiedAt==="string"&&Number.isFinite(Date.parse(r.verifiedAt))&&Date.parse(r.verifiedAt)>=Date.parse(r.acceptedAt);
};
/** Generic boundary. Provider-specific transport and verifier are deployment-supplied. */
export class ResolvedPurchaseOrderDeliveryProvider implements PurchaseOrderDeliveryProvider{
 constructor(readonly channel:ProcurementDispatchChannel,private readonly credentials:PurchaseOrderProviderCredentialResolver,private readonly transport:PurchaseOrderProviderTransport,private readonly verifier:PurchaseOrderProviderReceiptVerifier){}
 async deliver(input:Parameters<PurchaseOrderDeliveryProvider["deliver"]>[0]):Promise<PurchaseOrderDeliveryResult>{
  const{route,orderSnapshot}=input,valid=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  if(!input.dispatchId.trim()||!input.idempotencyKey.trim()||!valid.test(route.providerConfigRef)||!valid.test(route.routeId)||!route.providerIdentity?.trim()||route.channel!==this.channel||route.routeId!==input.route.routeId||!route.active||route.supplierId!==orderSnapshot.supplierId||!orderSnapshot.id.trim()||!orderSnapshot.ownerId.trim()||!orderSnapshot.projectId.trim()||orderSnapshot.status!=="approved_pending_dispatch")return{outcome:"rejected_before_send",errorCode:"INVALID_PURCHASE_ORDER_ROUTE_OR_SNAPSHOT"};
  if(input.signal?.aborted)return{outcome:"unknown",errorCode:"DELIVERY_ABORTED"};
  const creds=await awaitWithAbort(this.credentials.resolve({ownerId:orderSnapshot.ownerId,projectId:orderSnapshot.projectId,supplierId:orderSnapshot.supplierId,routeId:route.routeId,channel:this.channel,providerConfigRef:route.providerConfigRef,signal:input.signal}),input.signal);
  if(!("value"in creds)||input.signal?.aborted)return{outcome:"unknown",errorCode:"DELIVERY_ABORTED"};
  const secret=creds.value;if(!secret||!Object.keys(secret).length||Object.entries(secret).some(([k,v])=>!k.trim()||typeof v!=="string"||!v.trim()))return{outcome:"rejected_before_send",errorCode:"PROVIDER_CREDENTIALS_UNAVAILABLE"};
  const sent=await awaitWithAbort(this.transport.send({dispatchId:input.dispatchId,idempotencyKey:input.idempotencyKey,ownerId:orderSnapshot.ownerId,projectId:orderSnapshot.projectId,supplierId:orderSnapshot.supplierId,route,orderSnapshot,credentials:secret,signal:input.signal}),input.signal);
  if(!("value"in sent)||input.signal?.aborted)return{outcome:"unknown",errorCode:"DELIVERY_ABORTED"};
  try{
   const checked=await awaitWithAbort(this.verifier.verify({response:sent.value,dispatchId:input.dispatchId,idempotencyKey:input.idempotencyKey,route,orderSnapshot,signal:input.signal}),input.signal);
   if(!("value"in checked)||input.signal?.aborted)return{outcome:"unknown",errorCode:"RECEIPT_VERIFICATION_ABORTED"};
   const result=checked.value;if(!result||typeof result!=="object")return{outcome:"unknown",errorCode:"INVALID_RECEIPT_VERIFICATION_RESULT"};
   if(result.outcome==="accepted")return verifiedReceipt(result.receipt,this.channel,route.providerIdentity!)?result:{outcome:"unknown",errorCode:"UNVERIFIED_PROVIDER_RECEIPT"};
   if((result.outcome==="unknown"||result.outcome==="rejected_before_send")&&typeof result.errorCode==="string"&&!!result.errorCode.trim())return result;
   return{outcome:"unknown",errorCode:"INVALID_RECEIPT_VERIFICATION_RESULT"};
  }catch{return{outcome:"unknown",errorCode:"PROVIDER_RECEIPT_VERIFICATION_FAILED"};}
 }
}
