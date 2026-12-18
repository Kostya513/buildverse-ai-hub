// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assertUniqueIfcGlobalIds, isValidIfcGlobalId, type BimElement } from "./BimModel";

const element = (globalId: string): BimElement => ({
  modelRevisionId: "revision-1",
  globalId,
  ifcType: "IfcWall",
  name: "Wall",
  description: null,
  propertySets: [],
  quantities: [],
  materialNames: [],
});

describe("BIM identity invariants", () => {
  it("accepts a syntactically valid IFC compressed GlobalId", () => {
    expect(isValidIfcGlobalId("0A1_b2C3d4E5f6G7h8I9jK")).toBe(true);
  });

  it("rejects malformed GlobalIds", () => {
    expect(isValidIfcGlobalId("wall-001")).toBe(false);
    expect(isValidIfcGlobalId("4A1_b2C3d4E5f6G7h8I9jK")).toBe(false);
  });

  it("rejects duplicate GlobalIds in one model revision", () => {
    expect(() => assertUniqueIfcGlobalIds([
      element("0A1_b2C3d4E5f6G7h8I9jK"),
      element("0A1_b2C3d4E5f6G7h8I9jK"),
    ])).toThrow("Duplicate IFC GlobalId");
  });

  it("rejects malformed element identities before persistence", () => {
    expect(() => assertUniqueIfcGlobalIds([element("not-an-ifc-id")])).toThrow("Invalid IFC GlobalId");
  });
});
