import { describe, expect, it } from "vitest";
import { readBuildverseProductionConfig } from "./startBuildverseProductionServer";

const validEnvironment = {
  NODE_ENV: "production",
  BUILDVERSE_DATABASE_URL: "postgres://buildverse:secret@db.internal:5432/buildverse",
  BUILDVERSE_PUBLIC_ORIGIN: "https://app.buildverse.example",
  BUILDVERSE_IFC_WASM_DIRECTORY: "/srv/buildverse/wasm",
  BUILDVERSE_TRUSTED_PROXY_ADDRESSES: "10.0.0.10, 10.0.0.11",
};

describe("BUILDVERSE production runtime configuration", () => {
  it("accepts a complete production configuration and defaults to a private listener", () => {
    expect(readBuildverseProductionConfig(validEnvironment)).toMatchObject({
      expectedOrigin: "https://app.buildverse.example",
      wasmDirectory: "/srv/buildverse/wasm",
      trustedProxyAddresses: ["10.0.0.10", "10.0.0.11"],
      host: "127.0.0.1",
      port: 3000,
      database: { ssl: true },
      stroymaxModel: null,
    });
  });

  it("rejects non-production mode", () => {
    expect(() => readBuildverseProductionConfig({ ...validEnvironment, NODE_ENV: "development" })).toThrow(/NODE_ENV=production/);
  });

  it("rejects non-HTTPS public origins", () => {
    expect(() => readBuildverseProductionConfig({ ...validEnvironment, BUILDVERSE_PUBLIC_ORIGIN: "http://app.buildverse.example" })).toThrow(/HTTPS origin/);
  });

  it("rejects missing trusted proxy configuration", () => {
    expect(() => readBuildverseProductionConfig({ ...validEnvironment, BUILDVERSE_TRUSTED_PROXY_ADDRESSES: "" })).toThrow(/trusted immediate reverse proxy/);
  });

  it("requires all StroyMax provider settings together and validates secure endpoints", () => {
    expect(() => readBuildverseProductionConfig({ ...validEnvironment, BUILDVERSE_STROYMAX_API_KEY: "secret" })).toThrow(/configured together/);
    expect(() => readBuildverseProductionConfig({ ...validEnvironment, BUILDVERSE_STROYMAX_API_BASE_URL: "http://model.internal", BUILDVERSE_STROYMAX_API_KEY: "secret", BUILDVERSE_STROYMAX_MODEL: "model-x" })).toThrow(/HTTPS URL/);
    expect(readBuildverseProductionConfig({ ...validEnvironment, BUILDVERSE_STROYMAX_API_BASE_URL: "https://api.example/v1", BUILDVERSE_STROYMAX_API_KEY: "secret", BUILDVERSE_STROYMAX_MODEL: "model-x" }).stroymaxModel).toEqual({ baseUrl: "https://api.example/v1", apiKey: "secret", model: "model-x" });
  });

  it("rejects invalid HTTP ports", () => {
    expect(() => readBuildverseProductionConfig({ ...validEnvironment, BUILDVERSE_HTTP_PORT: "70000" })).toThrow(/integer from 1 to 65535/);
  });
});
