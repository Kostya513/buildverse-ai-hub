import {randomUUID} from "node:crypto";
import type {BuyerVerificationAlertOutbox} from "@/application/ports/BuyerVerificationAlertOutbox";
export interface BuyerVerificationAlertChannel {
 readonly channelId:string;
 deliver(input:{alertId:string;eventCode:string;severity:string;payload:Readonly<Record<string,unknown>>;idempotencyKey:string}):Promise<
  {status:"delivered";providerReference?:string}|{status:"retryable_failure";errorCode:string}|{status:"permanent_failure";errorCode:string}|{status:"unknown";errorCode:string}
 >;
}
export interface BuyerVerificationAlertDeliveryWorkerOptions {
 outbox:BuyerVerificationAlertOutbox;
 channel:BuyerVerificationAlertChannel;
 now?:()=>Date;
 createLeaseToken?:()=>string;
 createAttemptId?:()=>string;
 leaseDurationMs?:number;
 pollIntervalMs?:number;
 maxRetryDelayMs?:number;
 maxAttempts?:number;
 onError?:(error:unknown)=>void;
}
export const startBuyerVerificationAlertDeliveryWorker=(options:BuyerVerificationAlertDeliveryWorkerOptions)=>{
 const now=options.now??(()=>new Date()),lease=options.leaseDurationMs??30000,poll=options.pollIntervalMs??1000,maxDelay=options.maxRetryDelayMs??900000,maxAttempts=options.maxAttempts??8;
 const leaseToken=options.createLeaseToken??randomUUID,attemptId=options.createAttemptId??randomUUID;
 for(const [v,n,min] of [[lease,"leaseDurationMs",5000],[poll,"pollIntervalMs",100],[maxDelay,"maxRetryDelayMs",1000],[maxAttempts,"maxAttempts",1]] as const)if(!Number.isSafeInteger(v)||v<min)throw new Error("Alert delivery worker "+n+" is invalid");
 let stopped=false,wake:(()=>void)|undefined;
 const wait=()=>new Promise<void>(resolve=>{const timer=setTimeout(()=>{wake=undefined;resolve();},poll);wake=()=>{clearTimeout(timer);wake=undefined;resolve();};});
 const backoff=(count:number,at:Date)=>new Date(at.getTime()+Math.min(1000*2**Math.min(Math.max(count-1,0),16),maxDelay)).toISOString();
 const loop=(async()=>{while(!stopped){try{
  const claimedAt=now();const job=await options.outbox.claimDue({now:claimedAt.toISOString(),leaseToken:leaseToken(),leaseExpiresAt:new Date(claimedAt.getTime()+lease).toISOString()});
  if(job){const attempt=attemptId();let result:Awaited<ReturnType<BuyerVerificationAlertChannel["deliver"]>>;
   try{result=await options.channel.deliver({alertId:job.alertId,eventCode:job.eventCode,severity:job.severity,payload:job.payload,idempotencyKey:job.alertId});}
   catch{result={status:"unknown",errorCode:"channel_delivery_result_unknown"};}
   const at=now();
   if(result.status==="delivered")await options.outbox.complete({alertId:job.alertId,leaseToken:job.leaseToken,attemptId:attempt,channel:options.channel.channelId,providerReference:result.providerReference,now:at.toISOString()});
   else if(result.status==="retryable_failure"&&job.attemptCount<maxAttempts)await options.outbox.retry({alertId:job.alertId,leaseToken:job.leaseToken,attemptId:attempt,channel:options.channel.channelId,errorCode:result.errorCode,availableAt:backoff(job.attemptCount,at),now:at.toISOString()});
   else await options.outbox.deadLetter({alertId:job.alertId,leaseToken:job.leaseToken,attemptId:attempt,channel:options.channel.channelId,errorCode:result.errorCode,now:at.toISOString()});
   continue;
  }
 }catch(error){try{options.onError?.(error);}catch{/* keep delivery process isolated */}}if(!stopped)await wait();}})();
 return {async close(){stopped=true;wake?.();await loop;}};
};
