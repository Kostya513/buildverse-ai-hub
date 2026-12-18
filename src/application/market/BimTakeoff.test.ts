import { describe, expect, it } from "vitest";
import type { BimElement } from "@/domain/bim/BimModel";
import { buildBimTakeoff, type BimTakeoffRule } from "./BimTakeoff";

const element: BimElement = {
  modelRevisionId: "revision-a",
  globalId: "0abcdefghijklmnopqrstu",
  ifcType: "IfcSlab",
  name: "Floor slab",
  description: null,
  propertySets: [{
    name: "Pset_SlabCommon",
    properties: [{ name: "LoadBearing", value: true }, { name: "FireRating", value: "REI 60" }],
  }],
  quantities: [{ name: "NetVolume", value: 12.5, quantityType: "volume", unit: "m3" }],
  materialNames: ["Concrete C30/37"],
};
const rule: BimTakeoffRule = {
  id: "slab-concrete",
  ifcTypes: ["IfcSlab"],
  quantityName: "NetVolume",
  unit: "m3",
  productCategory: "concrete",
  specificationProperties: { fireRating: "FireRating", loadBearing: "LoadBearing" },
};
const context = { ownerId: "owner-a", projectId: "project-a", modelRevisionId: "revision-a" };

describe("buildBimTakeoff", () => {
  it("creates draft procurement requirements from explicit IFC rules and quantities", () => {
    const result = buildBimTakeoff([element], [rule], context);
    expect(result.issues).toEqual([]);
    expect(result.requirements).toHaveLength(1);
    expect(result.requirements[0]).toMatchObject({
      ownerId: "owner-a", projectId: "project-a", modelRevisionId: "revision-a",
      elementGlobalId: element.globalId, productCategory: "concrete",
      quantity: 12.5, unit: "m3", status: "draft",
      specification: { fireRating: "REI 60", loadBearing: true },
    });
  });

  it("does not estimate absent quantities or convert units", () => {
    const missing = { ...element, quantities: [] };
    const mismatch = { ...element, quantities: [{ ...element.quantities[0], unit: "ft3" }] };
    const result = buildBimTakeoff([missing, mismatch], [rule], context);
    expect(result.requirements).toEqual([]);
    expect(result.issues.map((issue) => issue.code)).toEqual(["quantity_missing", "unit_mismatch"]);
  });

  it("does not create a requirement when a configured IFC property is absent", () => {
    const result = buildBimTakeoff([element], [{ ...rule, specificationProperties: { grade: "ConcreteGrade" } }], context);
    expect(result.requirements).toEqual([]);
    expect(result.issues[0].code).toBe("property_missing");
  });

  it("ignores elements from other revisions and duplicate rule identifiers", () => {
    const result = buildBimTakeoff([element, { ...element, modelRevisionId: "revision-old" }], [rule, rule], context);
    expect(result.requirements).toHaveLength(1);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].code).toBe("duplicate_rule");
  });
});
