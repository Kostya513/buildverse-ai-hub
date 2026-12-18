// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { BimElement } from "./BimModel";
import { runBimQuantityTakeoff, type BimTakeoffRule } from "./BimQuantityTakeoff";

const globalId = "0A1_b2C3d4E5f6G7h8I9jK";
const element = (overrides: Partial<BimElement> = {}): BimElement => ({
  modelRevisionId: "revision-1",
  globalId,
  ifcType: "IfcWall",
  name: "External wall",
  description: null,
  propertySets: [{
    name: "Pset_WallCommon",
    properties: [{ name: "LoadBearing", value: true }, { name: "FireRating", value: "REI 120" }],
  }],
  quantities: [{ name: "NetVolume", value: 12.5, quantityType: "volume", unit: "m3" }],
  materialNames: ["Concrete"],
  ...overrides,
});
const rule: BimTakeoffRule = {
  id: "wall-concrete-volume",
  ifcTypes: ["IfcWall"],
  productCategory: "concrete",
  quantityName: "NetVolume",
  unit: "m3",
  specificationProperties: { fireRating: "FireRating" },
};
const run = (elements: BimElement[], rules = [rule]) => runBimQuantityTakeoff({
  ownerId: "owner-1",
  projectId: "project-1",
  modelRevisionId: "revision-1",
  elements,
  rules,
  createRequirementId: (elementId, ruleId) => `req:${elementId}:${ruleId}`,
});

describe("BIM quantity takeoff", () => {
  it("creates a draft market requirement from explicit IFC quantity and property evidence", () => {
    const result = run([element()]);
    expect(result.requirements).toHaveLength(1);
    expect(result.requirements[0]).toMatchObject({
      ownerId: "owner-1",
      projectId: "project-1",
      modelRevisionId: "revision-1",
      elementGlobalId: globalId,
      productCategory: "concrete",
      quantity: 12.5,
      unit: "m3",
      specification: { fireRating: "REI 120" },
      status: "draft",
    });
    expect(result.evidence[0]).toMatchObject({
      elementGlobalId: globalId,
      quantityName: "NetVolume",
      quantityValue: 12.5,
      quantityUnit: "m3",
      sourcePropertyNames: ["Pset_WallCommon.FireRating"],
    });
  });

  it("does not invent quantities when the expected IFC quantity is absent", () => {
    const result = run([element({ quantities: [] })]);
    expect(result.requirements).toHaveLength(0);
    expect(result.issues[0].code).toBe("QUANTITY_NOT_FOUND");
  });

  it("rejects ambiguous quantities and units rather than converting or choosing", () => {
    const ambiguous = element({
      quantities: [
        { name: "NetVolume", value: 12.5, quantityType: "volume", unit: "m3" },
        { name: "NetVolume", value: 13, quantityType: "volume", unit: "m3" },
      ],
    });
    expect(run([ambiguous]).issues[0].code).toBe("AMBIGUOUS_QUANTITY");
    const wrongUnit = element({
      quantities: [{ name: "NetVolume", value: 12.5, quantityType: "volume", unit: "ft3" }],
    });
    expect(run([wrongUnit]).issues[0].code).toBe("UNIT_MISMATCH");
  });

  it("requires explicit property mapping when rules specify technical attributes", () => {
    const result = run([element({ propertySets: [] })]);
    expect(result.requirements).toHaveLength(0);
    expect(result.issues[0].code).toBe("MISSING_SPECIFICATION");
  });

  it("flags unknown IFC types and ambiguous rules", () => {
    expect(run([element({ ifcType: "IfcProxy" })]).issues[0].code).toBe("NO_MATCHING_RULE");
    expect(run([element()], [rule, { ...rule, id: "duplicate-rule" }]).issues[0].code).toBe("AMBIGUOUS_RULE");
  });

  it("rejects elements from another model revision", () => {
    expect(run([element({ modelRevisionId: "old-revision" })]).issues[0].code).toBe("INVALID_ELEMENT_ID");
  });
});
