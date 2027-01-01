import { randomUUID } from "node:crypto";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BuyerVerificationAlertOutbox, BuyerVerificationAlertSeverity } from "@/application/ports/BuyerVerificationAlertOutbox";
type Row=Record<string,unknown>;
const iso=(value:unknown)=>value instanceof Date?value.toISOString():new Date(String(value)).toISOString();
const text=(value:string,label:string,max=256)=>{if(!value.trim()||value.length>max)throw new Error(label+" is invalid");};
const parse=(value:unknown):Record<string,unknown>=>typeof value==="string"?JSON.parse(value) as Record<string,unknown>:value as Record<string,unknown>;
export class PostgresBuyerVerificationAlertOutboxRepository implements BuyerVerificationAlertOutbox {
 constructor(private readonly pool:BimSqlPool){}
 async recordTransition(input:Parameters<BuyerVerificationAlertOutbox["recordTransition"]>[0]){
  text(input.alertId,"Alert id");text(input.monitorKey,"Monitor key",128);text(input.fingerprint,"Fingerprint",128);text(input.eventCode,"Event code",128);
  const at=new Date(input.occurredAt);if(!Number.isFinite(at.getTime()))throw new Error("Alert timestamp is invalid");
  const client=await this.pool.connect();
  try{
   await client.query("BEGIN");
   await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["buyer-verification-alert:"+input.monitorKey]);
   const current=await client.query<Row>("SELECT fingerprint FROM buildverse_buyer_verification_alert_states WHERE monitor_key=$1 FOR UPDATE",[input.monitorKey]);
   if(current.rows[0]&&String(current.rows[0].fingerprint)===input.fingerprint){await client.query("COMMIT");return {alertId:input.alertId,recorded:false};}
   await client.query(`INSERT INTO buildverse_buyer_verification_alert_states(monitor_key,fingerprint,severity,updated_at)
    VALUES($1,$2,$3,$4) ON CONFLICT(monitor_key) DO UPDATE SET fingerprint=EXCLUDED.fingerprint,severity=EXCLUDED.severity,updated_at=EXCLUDED.updated_at`,
    [input.monitorKey,input.fingerprint,input.severity,at.toISOString()]);
   await client.query(`INSERT INTO buildverse_buyer_verification_alert_outbox
    (alert_id,monitor_key,transition_key,severity,event_code,payload_json,state,available_at,created_at,updated_at)
    VALUES($1,$2,$3,$4,$5,$6::jsonb,'pending',$7,$7,$7)`,
    [input.alertId,input.monitorKey,randomUUID(),input.severity,input.eventCode,JSON.stringify(input.payload),at.toISOString()]);
   await client.query("COMMIT");return {alertId:input.alertId,recorded:true};
  }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve original */}throw error;}finally{client.release();}
 }
 async claimDue(input:Parameters<BuyerVerificationAlertOutbox["claimDue"]>[0]){
  const now=new Date(input.now),expires=new Date(input.leaseExpiresAt);text(input.leaseToken,"Lease token");
  if(!Number.isFinite(now.getTime())||!Number.isFinite(expires.getTime())||expires<=now)throw new Error("Alert lease interval is invalid");
  const client=await this.pool.connect();
  try{
   await client.query("BEGIN");
   const result=await client.query<Row>(`WITH candidate AS (
    SELECT alert_id FROM buildverse_buyer_verification_alert_outbox
    WHERE (state='pending' AND available_at<=$1) OR (state='leased' AND lease_expires_at<=$1)
    ORDER BY available_at,created_at,alert_id FOR UPDATE SKIP LOCKED LIMIT 1)
   UPDATE buildverse_buyer_verification_alert_outbox o SET state='leased',lease_token=$2,lease_expires_at=$3,
    attempt_count=o.attempt_count+1,updated_at=$1 FROM candidate c WHERE o.alert_id=c.alert_id
   RETURNING o.alert_id,o.monitor_key,o.severity,o.event_code,o.payload_json,o.attempt_count`,
   [now.toISOString(),input.leaseToken,expires.toISOString()]);
   await client.query("COMMIT");
   const row=result.rows[0];return row?{alertId:String(row.alert_id),monitorKey:String(row.monitor_key),severity:String(row.severity) as BuyerVerificationAlertSeverity,eventCode:String(row.event_code),payload:parse(row.payload_json),attemptCount:Number(row.attempt_count),leaseToken:input.leaseToken}:null;
  }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve original */}throw error;}finally{client.release();}
 }
 private async settle(input:{alertId:string;leaseToken:string;attemptId:string;channel:string;now:string;outcome:"delivered"|"retryable_failure"|"permanent_failure"|"unknown";providerReference?:string;errorCode?:string;state:"delivered"|"pending"|"dead_letter";availableAt?:string}){
  for(const [v,l] of [[input.alertId,"Alert id"],[input.leaseToken,"Lease token"],[input.attemptId,"Attempt id"],[input.channel,"Channel"]] as const)text(v,l);
  const now=new Date(input.now);if(!Number.isFinite(now.getTime()))throw new Error("Alert attempt timestamp is invalid");
  const client=await this.pool.connect();try{await client.query("BEGIN");
   const updated=await client.query(`UPDATE buildverse_buyer_verification_alert_outbox SET state=$3,available_at=COALESCE($4,available_at),
    lease_token=NULL,lease_expires_at=NULL,delivered_at=CASE WHEN $3='delivered' THEN $5 ELSE NULL END,
    last_error_code=$6,updated_at=$5 WHERE alert_id=$1 AND state='leased' AND lease_token=$2 AND lease_expires_at>$5`,
    [input.alertId,input.leaseToken,input.state,input.availableAt??null,now.toISOString(),input.errorCode??null]);
   if(updated.rowCount!==1){await client.query("ROLLBACK");return false;}
   const attempt=await client.query<Row>("SELECT attempt_count FROM buildverse_buyer_verification_alert_outbox WHERE alert_id=$1",[input.alertId]);
   await client.query(`INSERT INTO buildverse_buyer_verification_alert_delivery_attempts
    (delivery_attempt_id,alert_id,attempt_number,channel,outcome,provider_reference,error_code,attempted_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [input.attemptId,input.alertId,Number(attempt.rows[0].attempt_count),input.channel,input.outcome,input.providerReference??null,input.errorCode??null,now.toISOString()]);
   await client.query("COMMIT");return true;
  }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve original */}throw error;}finally{client.release();}
 }
 complete(input:Parameters<BuyerVerificationAlertOutbox["complete"]>[0]){return this.settle({...input,outcome:"delivered",state:"delivered"});}
 retry(input:Parameters<BuyerVerificationAlertOutbox["retry"]>[0]){return this.settle({...input,outcome:"retryable_failure",state:"pending",availableAt:input.availableAt});}
 deadLetter(input:Parameters<BuyerVerificationAlertOutbox["deadLetter"]>[0]){return this.settle({...input,outcome:"permanent_failure",state:"dead_letter"});}
}
