import type { ProcurementDeliveryProvider } from "@/application/ports/ProcurementDispatchWorker";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresProcurementDispatchWorkerRepository } from "@/infrastructure/market/PostgresProcurementDispatchRepository";
import { startProcurementDispatchWorker, type ProcurementDispatchWorkerServiceOptions } from "@/infrastructure/market/ProcurementDispatchWorkerService";

export interface StartBuildverseProductionDispatchWorkerOptions {
  /** A server-only PostgreSQL pool created from the production database configuration. */
  pool: BimSqlPool;
  /** Trusted protocol adapters with credentials resolved by a server-side secret manager. */
  providers: readonly ProcurementDeliveryProvider[];
  /** Closes the owning PostgreSQL client after the worker has drained. */
  closeDatabase: () => Promise<void>;
  now?: ProcurementDispatchWorkerServiceOptions["now"];
  createLeaseToken?: ProcurementDispatchWorkerServiceOptions["createLeaseToken"];
  leaseDurationMs?: number;
  pollIntervalMs?: number;
  maxRetryDelayMs?: number;
  onError?: (error: unknown) => void;
}

export interface RunningBuildverseProductionDispatchWorker {
  close(): Promise<void>;
}

/**
 * Production worker composition root, intended for a dedicated trusted process.
 * Provider adapters and their secret manager are injected by deployment code;
 * no placeholder transport or implicit external delivery is enabled here.
 */
export const startBuildverseProductionDispatchWorker = async (
  options: StartBuildverseProductionDispatchWorkerOptions,
): Promise<RunningBuildverseProductionDispatchWorker> => {
  let worker: ReturnType<typeof startProcurementDispatchWorker>;
  try {
    const requiredChannels = new Set(["supplier_portal", "email_gateway", "edi"]);
    for (const provider of options.providers) {
      if (!provider || !requiredChannels.has(provider.channel) || typeof provider.deliver !== "function") {
        throw new Error("Production dispatch worker requires valid trusted adapters for every delivery channel");
      }
      requiredChannels.delete(provider.channel);
    }
    if (requiredChannels.size > 0) {
      throw new Error("Production dispatch worker cannot start until every delivery channel has a trusted adapter");
    }

    worker = startProcurementDispatchWorker({
      jobs: new PostgresProcurementDispatchWorkerRepository(options.pool),
      providers: options.providers,
      now: options.now,
      createLeaseToken: options.createLeaseToken,
      leaseDurationMs: options.leaseDurationMs,
      pollIntervalMs: options.pollIntervalMs,
      maxRetryDelayMs: options.maxRetryDelayMs,
      // Never log provider error messages: adapters may include remote payloads
      // or secret-bearing diagnostics. Operators still get a safe failure signal.
      onError: options.onError ?? ((error: unknown) => {
        console.error("BUILDVERSE procurement dispatch worker iteration failed", {
          errorType: error instanceof Error ? error.name : "UnknownError",
        });
      }),
    });
  } catch (startupError) {
    try {
      await options.closeDatabase();
    } catch (databaseCloseError) {
      const combinedError = new Error(
        "BUILDVERSE dispatch worker startup and database cleanup both failed",
      );
      Object.assign(combinedError, { errors: [startupError, databaseCloseError] });
      throw combinedError;
    }
    throw startupError;
  }

  let closing: Promise<void> | undefined;
  return {
    close() {
      closing ??= (async () => {
        let workerError: unknown;
        try {
          await worker.close();
        } catch (error) {
          workerError = error;
        }
        try {
          await options.closeDatabase();
        } catch (databaseError) {
          if (workerError) {
            const shutdownError = new Error("BUILDVERSE dispatch worker and database shutdown both failed");
            Object.assign(shutdownError, { errors: [workerError, databaseError] });
            throw shutdownError;
          }
          throw databaseError;
        }
        if (workerError) throw workerError;
      })();
      return closing;
    },
  };
};
