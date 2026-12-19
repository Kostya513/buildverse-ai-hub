import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { createBuildverseApiServer, type CreateBuildverseApiServerOptions } from "./createBuildverseApiServer";
import { startBuildverseNodeServer, type RunningBuildverseNodeServer } from "./startBuildverseNodeServer";

export interface StartBuildverseApiServerOptions extends CreateBuildverseApiServerOptions { host?: string; port?: number; maxRequestBytes?: number }
export interface RunningBuildverseApi { http: RunningBuildverseNodeServer; api: ReturnType<typeof createBuildverseApiServer> }

/** Composes and starts the complete account + BIM API on the Node HTTP runtime. */
export const startBuildverseApiServer = async (options: StartBuildverseApiServerOptions): Promise<RunningBuildverseApi> => {
  const api = createBuildverseApiServer(options);
  const http = await startBuildverseNodeServer({ handler: api.handleRequest, host: options.host, port: options.port, maxRequestBytes: options.maxRequestBytes ?? ((options.maxSourceBytes ?? 100 * 1024 * 1024) + 1024 * 1024) });
  return { http, api };
};

export type BuildverseApiServerDependencies = { pool: BimSqlPool; parser: IfcParser };