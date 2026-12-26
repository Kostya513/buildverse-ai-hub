import type { PurchaseOrderDeliveryProvider } from "@/application/ports/PurchaseOrderDispatchWorker";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresPurchaseOrderDispatchWorkerRepository } from "@/infrastructure/market/PostgresPurchaseOrderDispatchWorkerRepository";
import {
  startPurchaseOrderDispatchWorker,
  type PurchaseOrderDispatchWorkerServiceOptions,
} from "@/infrastructure/market/PurchaseOrderDispatchWorkerService";

export interface StartBuildverseProductionPurchaseOrderDispatchWorkerOptions {
  pool: BimSqlPool;
  providers: readonly PurchaseOrderDeliveryProvider[];
  closeDatabase: () => Promise<void>;
  now?: PurchaseOrderDispatchWorkerServiceOptions["now"];
  createLeaseToken?: PurchaseOrderDispatchWorkerServiceOptions["createLeaseToken"];
  leaseDurationMs?: number;
  pollIntervalMs?: number;
  onError?: (error: unknown) => void;
}
export interface RunningBuildverseProductionPurchaseOrderDispatchWorker { close(): Promise<void>; }

/** Dedicated production composition root; never starts from the public API process. */
export const startBuildverseProductionPurchaseOrderDispatchWorker = async (
  options: StartBuildverseProductionPurchaseOrderDispatchWorkerOptions,
): Promise<RunningBuildverseProductionPurchaseOrderDispatchWorker> => {
  const supported = new Set(["supplier_portal","email_gateway","edi"]);
  const required = new Set(supported);
  try {
    for (const provider of options.providers) {
      if (!provider || !supported.has(provider.channel) || typeof provider.deliver !== "function") {
        throw new Error("Purchase order worker provider registry contains an invalid adapter");
      }
      if (!required.delete(provider.channel)) {
        throw new Error("Purchase order worker provider registry contains duplicate channels");
      }
    }
    if (required.size > 0) {
      throw new Error("Purchase order worker requires trusted adapters for every delivery channel");
    }
    const worker = startPurchaseOrderDispatchWorker({
      jobs: new PostgresPurchaseOrderDispatchWorkerRepository(options.pool),
      providers: options.providers, now: options.now,
      createLeaseToken: options.createLeaseToken, leaseDurationMs: options.leaseDurationMs,
      pollIntervalMs: options.pollIntervalMs,
      onError: options.onError ?? ((error: unknown) => {
        console.error("BUILDVERSE purchase order dispatch worker iteration failed", {
          errorType: error instanceof Error ? error.name : "UnknownError",
        });
      }),
    });
    let closing: Promise<void> | undefined;
    return {
      close() {
        closing ??= (async () => {
          let workerError: unknown;
          try { await worker.close(); } catch (error) { workerError = error; }
          try { await options.closeDatabase(); }
          catch (databaseError) {
            if (workerError) {
              const combined = new Error("Purchase order worker and database shutdown both failed");
              Object.assign(combined,{errors:[workerError,databaseError]});
              throw combined;
            }
            throw databaseError;
          }
          if (workerError) throw workerError;
        })();
        return closing;
      },
    };
  } catch (startupError) {
    try { await options.closeDatabase(); }
    catch (databaseCloseError) {
      const combined = new Error("Purchase order worker startup and database cleanup both failed");
      Object.assign(combined,{errors:[startupError,databaseCloseError]});
      throw combined;
    }
    throw startupError;
  }
};
