import { isAbsolute } from "node:path";
import { IfcAPI } from "web-ifc";
import type { IfcParser } from "@/application/ports/IfcParser";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

/**
 * Creates the server-side IFC parser. Unlike the browser factory, this module
 * does not import Vite URL assets: the deployment supplies the absolute
 * directory containing the Node WebIFC WASM runtime.
 */
export const createNodeWebIfcParser = (options: { wasmDirectory: string }): IfcParser => {
  const wasmDirectory = options.wasmDirectory.trim();
  if (!wasmDirectory || !isAbsolute(wasmDirectory)) {
    throw new Error("BUILDVERSE_IFC_WASM_DIRECTORY must be an absolute filesystem path");
  }
  const api = new IfcAPI();
  return new WebIfcParserAdapter({
    api: api as unknown as WebIfcApi,
    wasmPath: wasmDirectory.endsWith("/") ? wasmDirectory : wasmDirectory + "/",
  });
};
