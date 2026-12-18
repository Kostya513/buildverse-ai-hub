import { IfcAPI } from "web-ifc";
import wasmUrl from "web-ifc/web-ifc.wasm?url";
import type { IfcParser } from "@/application/ports/IfcParser";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

/**
 * Creates the production web-ifc parser with the WASM binary resolved by Vite.
 * The parser instance owns its API lifecycle; parsed geometry is copied out
 * before the IFC model is closed by WebIfcParserAdapter.
 */
export const createWebIfcParser = (): IfcParser => {
  const api = new IfcAPI();
  return new WebIfcParserAdapter({
    api: api as unknown as WebIfcApi,
    wasmPath: wasmUrl,
  });
};
