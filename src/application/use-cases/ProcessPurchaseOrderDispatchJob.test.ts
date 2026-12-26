import { describe, expect, it, vi } from "vitest";
import type { PurchaseOrderDispatchJob } from "@/application/ports/PurchaseOrderDispatchWorker";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import { processPurchaseOrderDispatchJob } from "./ProcessPurchaseOrderDispatchJob";

const job: PurchaseOrderDispatchJob = {
  dispatchId:"dispatch-1",idempotencyKey:"po-1",ownerId:"owner-1",projectId:"project-1",
  requestedBy:"owner-1",requestedAt:"2026-12-26T10:00:00.000Z",purchaseOrderId:"po-1",
  supplierId:"supplier-1",routeId:"route-1",channel:"supplier_portal",
  routeSnapshot:{supplierId:"supplier-1",routeId:"route-1",channel:"supplier_portal",
    verifiedAt:"2026-12-26T09:00:00.000Z",validUntil:null,active:true,providerConfigRef:"cfg-1",providerIdentity:"supplier.example"},
  orderSnapshot:{id:"po-1",ownerId:"owner-1",projectId:"project-1",rfqId:"rfq-1",quoteId:"quote-1",
    supplierId:"supplier-1",currency:"EUR",status:"approved_pending_dispatch",approvedAt:"2026-12-26T09:30:00.000Z",
    approvedBy:"owner-1",approvalRationale:"Reviewed commercial terms and delivery constraints.",
    rfqSnapshot:{} as never,quoteSnapshot:{} as never,assessmentSnapshot:{} as never},
  state:"processing",attempt:1,availableAt:"2026-12-26T10:00:00.000Z",leaseToken:"lease-1",
  leaseExpiresAt:"2026-12-26T10:01:00.000Z",providerMessageId:null,deliveredAt:null,lastErrorCode:null,
};
const input={now:"2026-12-26T10:00:00.000Z",leaseToken:"lease-1",leaseDurationMs:30_000,
  currentTime:()=>new Date("2026-12-26T10:00:05.000Z")};
const repository=()=>({
  claimDue:vi.fn(async()=>job),renewLease:vi.fn(async()=>true),
  markDelivered:vi.fn(async()=>({...job,state:"delivered" as const})),
  markDeliveryUnknown:vi.fn(async()=>({...job,state:"delivery_unknown" as const})),
  markPermanentFailed:vi.fn(async()=>({...job,state:"permanent_failed" as const})),
});

describe("processPurchaseOrderDispatchJob",()=>{
  it("persists a validated provider receipt using the current lease",async()=>{
    const jobs=repository();
    const providers=[{channel:"supplier_portal" as const,deliver:vi.fn(async()=>({
      outcome:"accepted" as const,receipt:{providerMessageId:"message-1",acceptedAt:"2026-12-26T10:00:03.000Z",channel:"supplier_portal" as const,providerIdentity:"supplier.example",verificationMethod:"signed-portal-receipt",evidenceReference:"sha256:0123456789abcdef",verifiedAt:"2026-12-26T10:00:04.000Z"},
    }))}];
    const result=await processPurchaseOrderDispatchJob(input,{jobs,providers});
    expect(result?.state).toBe("delivered");
    expect(jobs.markDelivered).toHaveBeenCalledWith(expect.objectContaining({
      dispatchId:"dispatch-1",leaseToken:"lease-1",receipt:expect.objectContaining({providerMessageId:"message-1"}),
    }));
  });
  it("quarantines ambiguous transport results instead of automatically resending",async()=>{
    const jobs=repository();
    const providers=[{channel:"supplier_portal" as const,deliver:vi.fn(async()=>({outcome:"unknown" as const,errorCode:"REMOTE_TIMEOUT"}))}];
    const result=await processPurchaseOrderDispatchJob(input,{jobs,providers});
    expect(result?.state).toBe("delivery_unknown");
    expect(jobs.markDeliveryUnknown).toHaveBeenCalledWith(expect.objectContaining({errorCode:"REMOTE_TIMEOUT"}));
    expect(jobs.markPermanentFailed).not.toHaveBeenCalled();
  });
  it("marks an explicit pre-send rejection as permanent without claiming delivery",async()=>{
    const jobs=repository();
    const providers=[{channel:"supplier_portal" as const,deliver:vi.fn(async()=>({outcome:"rejected_before_send" as const,errorCode:"SUPPLIER_ENDPOINT_DISABLED"}))}];
    const result=await processPurchaseOrderDispatchJob(input,{jobs,providers});
    expect(result?.state).toBe("permanent_failed");
    expect(jobs.markPermanentFailed).toHaveBeenCalledWith(expect.objectContaining({errorCode:"SUPPLIER_ENDPOINT_DISABLED"}));
  });
  it("quarantines malformed provider responses because the remote side effect is unknown",async()=>{
    const jobs=repository();
    const providers=[{channel:"supplier_portal" as const,deliver:vi.fn(async()=>({outcome:"accepted",receipt:{}} as never))}];
    const result=await processPurchaseOrderDispatchJob(input,{jobs,providers});
    expect(result?.state).toBe("delivery_unknown");
    expect(jobs.markDeliveryUnknown).toHaveBeenCalledWith(expect.objectContaining({errorCode:"INVALID_PROVIDER_RESPONSE"}));
  });
  it("rejects an order snapshot that does not match the outbox tenant, project, order or supplier",async()=>{
    const mismatches: PurchaseOrder[]=[
      {...job.orderSnapshot,id:"other-po"},
      {...job.orderSnapshot,ownerId:"other-owner"},
      {...job.orderSnapshot,projectId:"other-project"},
      {...job.orderSnapshot,supplierId:"other-supplier"},
      {...job.orderSnapshot,status:"draft"} as unknown as PurchaseOrder,
    ];
    for(const orderSnapshot of mismatches){
      const jobs=repository();
      jobs.claimDue.mockResolvedValue({...job,orderSnapshot});
      const deliver=vi.fn();
      const result=await processPurchaseOrderDispatchJob(input,{jobs,providers:[{channel:"supplier_portal",deliver}]});
      expect(result?.state).toBe("permanent_failed");
      expect(jobs.markPermanentFailed).toHaveBeenCalledWith(expect.objectContaining({
        errorCode:"PURCHASE_ORDER_DISPATCH_SNAPSHOT_MISMATCH",
      }));
      expect(deliver).not.toHaveBeenCalled();
    }
  });
  it("rejects malformed or mismatched verified route snapshots before provider invocation",async()=>{
    const malformedRoutes=[
      {...job.routeSnapshot,channel:"edi" as const},
      {...job.routeSnapshot,verifiedAt:"not-a-date"},
      {...job.routeSnapshot,validUntil:"not-a-date"},
      {...job.routeSnapshot,providerConfigRef:""},
      {...job.routeSnapshot,providerIdentity:undefined},
    ];
    for(const routeSnapshot of malformedRoutes){
      const jobs=repository();
      jobs.claimDue.mockResolvedValue({...job,routeSnapshot});
      const deliver=vi.fn();
      const result=await processPurchaseOrderDispatchJob(input,{jobs,providers:[{channel:"supplier_portal",deliver}]});
      expect(result?.state).toBe("permanent_failed");
      expect(jobs.markPermanentFailed).toHaveBeenCalledWith(expect.objectContaining({
        errorCode:"SUPPLIER_ROUTE_INACTIVE_BEFORE_SEND",
      }));
      expect(deliver).not.toHaveBeenCalled();
    }
  });
  it("never sends when the verified route is no longer active",async()=>{
    const jobs=repository();
    jobs.claimDue.mockResolvedValue({...job,routeSnapshot:{...job.routeSnapshot,active:false}});
    const deliver=vi.fn();
    const result=await processPurchaseOrderDispatchJob(input,{jobs,providers:[{channel:"supplier_portal",deliver}]});
    expect(result?.state).toBe("permanent_failed");
    expect(deliver).not.toHaveBeenCalled();
  });
  it("does not write a result after the lease is lost",async()=>{
    const jobs=repository();
    jobs.renewLease.mockResolvedValue(false);
    const deliver=vi.fn(async()=>new Promise<never>(()=>{}));
    const controller=new AbortController();
    const processing=processPurchaseOrderDispatchJob({...input,leaseDurationMs:5_000,leaseRenewalIntervalMs:100,
      currentTime:()=>new Date("2026-12-26T10:00:06.000Z")},{jobs,providers:[{channel:"supplier_portal",deliver}],});
    setTimeout(()=>controller.abort(),10);
    const result=await processing;
    expect(result).toBeNull();
    expect(jobs.markDelivered).not.toHaveBeenCalled();
    expect(jobs.markDeliveryUnknown).not.toHaveBeenCalled();
  });
});
