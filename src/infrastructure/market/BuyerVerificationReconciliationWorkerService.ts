import {createHash,randomUUID} from "node:crypto";
import type {BuyerVerificationProviderEventReconciler,BuyerVerificationReconciliationQueue} from "@/application/ports/BuyerVerificationProviderEventInbox";
export interface BuyerVerificationReconciliationWorkerOptions {queue:BuyerVerificationReconciliationQueue;reconciler:BuyerVerificationProviderEventReconciler;providers:Readonly<Record<string,{providerIdentity:string}>>;now?:()=>Date;createLeaseToken?:()=>string;leaseDurationMs?:number;pollIntervalMs?:number;maxRetryDelayMs?:number;onError?:(error:unknown)=>void;}
export interface RunningBuyerVerificationReconciliationWorker {close():Promise<void>}
export const startBuyerVerificationReconciliationWorker=(options:BuyerVerificationReconciliationWorkerOptions):RunningBuyerVerificationReconciliationWorker=>{
 const now=options.now??(()=>new Date()),createLeaseToken=options.createLeaseToken??randomUUID,leaseDurationMs=options.leaseDurationMs??60000,pollIntervalMs=options.pollIntervalMs??1000,maxRetryDelayMs=options.maxRetryDelayMs??3600000;
 if(!Number.isSafeInteger(leaseDurationMs)||leaseDurationMs<5000)throw new Error("Buyer verification worker lease must be at least five seconds");
 if(!Number.isSafeInteger(pollIntervalMs)||pollIntervalMs<100)throw new Error("Buyer verification worker poll interval must be at least 100ms");
 if(!Number.isSafeInteger(maxRetryDelayMs)||maxRetryDelayMs<1000)throw new Error("Buyer verification worker maximum retry delay must be at least one second");
 for(const [id,p] of Object.entries(options.providers))if(!id.trim()||id.length>128||!p?.providerIdentity?.trim()||p.providerIdentity.length>256)throw new Error("Buyer verification worker provider registry is invalid");
 let stopped=false,wake:(()=>void)|undefined;
 const wait=()=>new Promise<void>(resolve=>{const timer=setTimeout(()=>{wake=undefined;resolve();},pollIntervalMs);wake=()=>{clearTimeout(timer);wake=undefined;resolve();};});
 const retryAt=(attempt:number,at:Date)=>new Date(at.getTime()+Math.min(1000*2**Math.min(Math.max(attempt-1,0),16),maxRetryDelayMs)).toISOString();
 const loop=(async()=>{while(!stopped){try{
  const claimedAt=now();if(!Number.isFinite(claimedAt.getTime()))throw new Error("Buyer verification worker clock is invalid");
  const leaseToken=createLeaseToken(),job=await options.queue.claimDue({now:claimedAt.toISOString(),leaseToken,leaseExpiresAt:new Date(claimedAt.getTime()+leaseDurationMs).toISOString()});
  if(job){
   if(job.eventState==="processed"||job.eventState==="quarantined"){await options.queue.finish({eventRecordId:job.eventRecordId,leaseToken,state:job.eventState==="processed"?"completed":"quarantined",now:now().toISOString()});continue;}
   const provider=options.providers[job.providerId];
   if(!provider||provider.providerIdentity!==job.providerIdentity){const at=now();await options.queue.reschedule({eventRecordId:job.eventRecordId,leaseToken,availableAt:retryAt(job.attemptCount,at),errorCode:"trusted_provider_configuration_unavailable",now:at.toISOString()});continue;}
   try{
    const verificationId="bvprov-"+createHash("sha256").update(job.eventRecordId).digest("hex").slice(0,40);
    const result=await options.reconciler.reconcile({eventRecordId:job.eventRecordId,providerId:job.providerId,providerIdentity:provider.providerIdentity,verificationId,processedAt:now().toISOString()});
    const at=now().toISOString();
    if(result.status==="pending_review")await options.queue.reschedule({eventRecordId:job.eventRecordId,leaseToken,availableAt:retryAt(job.attemptCount,now()),errorCode:"awaiting_independent_review",now:at});
    else await options.queue.finish({eventRecordId:job.eventRecordId,leaseToken,state:result.status==="processed"?"completed":"quarantined",now:at,errorCode:result.status==="quarantined"?result.reason:undefined});
   }catch(error){const at=now();try{await options.queue.reschedule({eventRecordId:job.eventRecordId,leaseToken,availableAt:retryAt(job.attemptCount,at),errorCode:"reconciliation_attempt_failed",now:at.toISOString()});}catch(queueError){try{options.onError?.(queueError);}catch{/* noop */}}try{options.onError?.(error);}catch{/* noop */}}
   continue;
  }
 }catch(error){try{options.onError?.(error);}catch{/* noop */}}if(!stopped)await wait();}})();
 return {async close(){stopped=true;wake?.();await loop;}};
};
