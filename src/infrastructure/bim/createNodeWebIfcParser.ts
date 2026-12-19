import { existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { IfcAPI } from "web-ifc";
import type { IfcParser } from "@/application/ports/IfcParser";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

/**
 * Creates the server-side IFC parser without Vite URL imports.
 * The deployment supplies the absolute directory containing web-ifc.wasm.
 */
export const createNodeWebIfcParser = (options: { wasmDirectory: string }): IfcParser => {
  const wasmDirectory = options.wasmDirectory.trim();
  if (!wasmDirectory || !isAbsolute(wasmDirectory)) {
    throw new Error("BUILDVERSE_IFC_WASM_DIRECTORY must be an absolute filesystem path");
  }
  let directoryIsValid = false;
  try {
    directoryIsValid = statSync(wasmDirectory).isDirectory();
  } catch {
    directoryIsValid = false;
  }
  if (!directoryIsValid || !existsSync(join(wasmDirectory, "web-ifc.wasm"))) {
    throw new Error("BUILDVERSE_IFC_WASM_DIRECTORY must contain the deployed web-ifc.wasm file");
  }
  const api = new IfcAPI();
  return new WebIfcParserAdapter({
    api: api as unknown as WebIfcApi,
    wasmPath: wasmDirectory.endsWith("/") ? wasmDirectory : wasmDirectory + "/",
  });
};
