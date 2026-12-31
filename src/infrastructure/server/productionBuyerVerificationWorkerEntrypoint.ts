import { startBuildverseProductionBuyerVerificationWorkerRuntime } from "./startBuildverseProductionBuyerVerificationWorkerRuntime";

const running = await startBuildverseProductionBuyerVerificationWorkerRuntime(process.env);
console.info("BUILDVERSE buyer verification reconciliation worker is running");

let shutdownPromise: Promise<void> | undefined;
const shutdown = (signal: NodeJS.Signals): void => {
  shutdownPromise ??= running.close().catch((error: unknown) => {
    console.error("BUILDVERSE buyer verification worker shutdown failed", {
      signal,
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
    process.exitCode = 1;
  });
};
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
