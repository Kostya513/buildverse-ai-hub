import {describe,it,expect,vi} from "vitest";
import {startBuyerVerificationAlertDeliveryWorker} from "./BuyerVerificationAlertDeliveryWorker";
import type {BuyerVerificationAlertOutbox} from "@/application/ports/BuyerVerificationAlertOutbox";
const job={alertId:"alert-1",monitorKey:"worker",severity:"critical" as const,eventCode:"queue_critical",payload:{status:"critical"},attemptCount:1,leaseToken:"lease-1"};
const makeOutbox=()=>({claimDue:vi.fn<BuyerVerificationAlertOutbox["claimDue"]>().mockResolvedValueOnce(job).mockResolvedValue(null),complete:vi.fn().mockResolvedValue(true),retry:vi.fn().mockResolvedValue(true),deadLetter:vi.fn().mockResolvedValue(true),recordTransition:vi.fn()}) as unknown as BuyerVerificationAlertOutbox;
describe("BuyerVerificationAlertDeliveryWorker",()=>{
 it("acknowledges a verified channel delivery with a stable alert idempotency key",async()=>{
  const outbox=makeOutbox();let close!:()=>Promise<void>;
  const worker=startBuyerVerificationAlertDeliveryWorker({outbox,channel:{channelId:"test-channel",deliver:vi.fn(async input=>{expect(input.idempotencyKey).toBe("alert-1");return {status:"delivered" as const,providerReference:"receipt-1"};})},pollIntervalMs:100,createLeaseToken:()=>"lease",createAttemptId:()=>"attempt"});
  close=worker.close;await new Promise(resolve=>setTimeout(resolve,0));await close();
  expect(outbox.complete).toHaveBeenCalledWith(expect.objectContaining({alertId:"alert-1",providerReference:"receipt-1",attemptId:"attempt"}));
 });
 it("schedules retryable failures with bounded retry timing",async()=>{
  const outbox=makeOutbox();const now=new Date("2027-01-01T00:00:00Z");
  const worker=startBuyerVerificationAlertDeliveryWorker({outbox,channel:{channelId:"test-channel",deliver:async()=>({status:"retryable_failure",errorCode:"temporarily_unavailable"})},now:()=>now,pollIntervalMs:100,createLeaseToken:()=>"lease",createAttemptId:()=>"attempt"});
  await new Promise(resolve=>setTimeout(resolve,0));await worker.close();
  expect(outbox.retry).toHaveBeenCalledWith(expect.objectContaining({availableAt:"2027-01-01T00:00:01.000Z",errorCode:"temporarily_unavailable"}));
 });
 it("does not blindly retry an unknown delivery result",async()=>{
  const outbox=makeOutbox();const worker=startBuyerVerificationAlertDeliveryWorker({outbox,channel:{channelId:"test-channel",deliver:async()=>({status:"unknown",errorCode:"receipt_unknown"})},pollIntervalMs:100,createLeaseToken:()=>"lease",createAttemptId:()=>"attempt"});
  await new Promise(resolve=>setTimeout(resolve,0));await worker.close();
  expect(outbox.deadLetter).toHaveBeenCalledWith(expect.objectContaining({errorCode:"receipt_unknown"}));
 });
});
