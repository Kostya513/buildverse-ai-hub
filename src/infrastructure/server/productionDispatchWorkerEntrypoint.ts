import { startBuildverseProductionDispatchWorkerRuntime } from "./startBuildverseProductionDispatchWorkerRuntime";

const running = await startBuildverseProductionDispatchWorkerRuntime(process.env);
console.info("BUILDVERSE procurement dispatch worker is running");

let shutdownPromise: Promise<void> | undefined;
const shutdown = (signal: NodeJS.Signals): void => {
  shutdownPromise ??= running.close().catch((error: unknown) => {
    console.error("BUILDVERSE procurement dispatch worker shutdown failed", { signal, error });
    process.exitCode = 1;
  });
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
