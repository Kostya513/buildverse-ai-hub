import { describe, expect, it, vi } from "vitest";
import { startBuildverseProductionPurchaseOrderDispatchWorker } from "./startBuildverseProductionPurchaseOrderDispatchWorker";
import { readBuildversePurchaseOrderDispatchWorkerRuntimeConfig } from "./startBuildverseProductionPurchaseOrderDispatchWorkerRuntime";

const provider=(channel:"supplier_portal"|"email_gateway"|"edi")=>({
  channel,deliver:vi.fn(async()=>({outcome:"unknown" as const,errorCode:"TEST_UNKNOWN"})),
});

describe("production purchase order dispatch worker composition",()=>{
  it("fails closed and closes the database when a delivery channel is missing",async()=>{
    const closeDatabase=vi.fn(async()=>undefined);
    await expect(startBuildverseProductionPurchaseOrderDispatchWorker({
      pool:{} as never,providers:[provider("supplier_portal")],closeDatabase,
    })).rejects.toThrow("requires trusted adapters for every delivery channel");
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });
  it("rejects duplicate delivery channel providers and closes the database",async()=>{
    const closeDatabase=vi.fn(async()=>undefined);
    await expect(startBuildverseProductionPurchaseOrderDispatchWorker({
      pool:{} as never,providers:[provider("supplier_portal"),provider("supplier_portal")],closeDatabase,
    })).rejects.toThrow("duplicate channels");
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });
  it("requires production mode and an absolute trusted provider module path",()=>{
    expect(()=>readBuildversePurchaseOrderDispatchWorkerRuntimeConfig({
      NODE_ENV:"development",BUILDVERSE_PURCHASE_ORDER_DISPATCH_PROVIDER_MODULE:"/opt/buildverse/providers.mjs",
    })).toThrow("NODE_ENV=production");
    expect(()=>readBuildversePurchaseOrderDispatchWorkerRuntimeConfig({
      NODE_ENV:"production",BUILDVERSE_PURCHASE_ORDER_DISPATCH_PROVIDER_MODULE:"relative/providers.mjs",
    })).toThrow("absolute path");
  });
});
