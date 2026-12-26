import { startBuildverseProductionPurchaseOrderDispatchWorkerRuntime } from "./startBuildverseProductionPurchaseOrderDispatchWorkerRuntime";

const running=await startBuildverseProductionPurchaseOrderDispatchWorkerRuntime(process.env);
console.info("BUILDVERSE purchase order dispatch worker is running");
let shutdownPromise:Promise<void>|undefined;
const shutdown=(signal:NodeJS.Signals):void=>{
  shutdownPromise??=running.close().catch((error:unknown)=>{
    console.error("BUILDVERSE purchase order dispatch worker shutdown failed",{signal,error});
    process.exitCode=1;
  });
};
process.once("SIGINT",()=>shutdown("SIGINT"));
process.once("SIGTERM",()=>shutdown("SIGTERM"));
