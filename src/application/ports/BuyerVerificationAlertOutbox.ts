export type BuyerVerificationAlertSeverity = "healthy" | "warning" | "critical" | "unavailable";
export interface BuyerVerificationAlertOutbox {
  recordTransition(input:{alertId:string;monitorKey:string;fingerprint:string;severity:BuyerVerificationAlertSeverity;eventCode:string;payload:Record<string,unknown>;occurredAt:string}):Promise<{alertId:string;recorded:boolean}>;
  claimDue(input:{now:string;leaseToken:string;leaseExpiresAt:string}):Promise<{alertId:string;monitorKey:string;severity:BuyerVerificationAlertSeverity;eventCode:string;payload:Record<string,unknown>;attemptCount:number;leaseToken:string}|null>;
  complete(input:{alertId:string;leaseToken:string;attemptId:string;channel:string;providerReference?:string;now:string}):Promise<boolean>;
  retry(input:{alertId:string;leaseToken:string;attemptId:string;channel:string;errorCode:string;availableAt:string;now:string}):Promise<boolean>;
  deadLetter(input:{alertId:string;leaseToken:string;attemptId:string;channel:string;errorCode:string;now:string}):Promise<boolean>;
}
