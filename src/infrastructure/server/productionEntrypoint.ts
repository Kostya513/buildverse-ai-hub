import { startBuildverseProductionServer } from "./startBuildverseProductionServer";

const running = await startBuildverseProductionServer(process.env);
console.info("BUILDVERSE API server is listening", {
  host: running.http.address.address,
  port: running.http.address.port,
});

let shutdownPromise: Promise<void> | undefined;
const shutdown = (signal: NodeJS.Signals): void => {
  shutdownPromise ??= running.close().catch((error: unknown) => {
    console.error("BUILDVERSE API shutdown failed", { signal, error });
    process.exitCode = 1;
  });
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
