// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createNodeWebIfcParser } from "./createNodeWebIfcParser";

describe("createNodeWebIfcParser", () => {
  it("rejects an empty or relative WASM directory", () => {
    expect(() => createNodeWebIfcParser({ wasmDirectory: "" })).toThrow(/absolute filesystem path/);
    expect(() => createNodeWebIfcParser({ wasmDirectory: "assets/wasm" })).toThrow(/absolute filesystem path/);
  });

  it("rejects a missing deployment directory or WASM binary", () => {
    expect(() => createNodeWebIfcParser({ wasmDirectory: "/definitely-not-a-buildverse-wasm-directory" })).toThrow(/contain the deployed web-ifc\.wasm file/);
  });
});
