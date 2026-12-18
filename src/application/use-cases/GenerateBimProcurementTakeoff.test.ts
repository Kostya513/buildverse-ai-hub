// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import type { BimElement } from "@/domain/bim/BimModel";
import { generateBimProcurementTakeoff } from "./GenerateBimProcurementTakeoff";

const globalId = "0A1_b2C3d4E5f6G7h8I9jK";
const element: BimElement = {
  modelRevisionId: "revision-1", globalId, ifcType: "IfcSlab",
  name: "Floor slab", description: null, propertySets: [],
  quantities: [{ name: "NetVolume", value: 8, quantityType: "volume", unit: "m3" }],
  materialNames: ["Concrete"],
};
const input = {
  ownerId: "owner-1", projectId: "project-1", modelRevisionId: "revision-1",
  elements: [element],
  rules: [{
    id: "slab-concrete", ifcTypes: ["IfcSlab"], productCategory: "concrete",
    quantityName: "NetVolume", unit: "m3",
  }],
  createRequirementId: () => "requirement-1",
};
const repository = (saveRequirement: ReturnType<typeof vi.fn>) => ({
  listSuppliers: vi.fn(), getProduct: vi.fn(), searchProducts: vi.fn(), listOffers: vi.fn(),
  saveRequirement, listRequirements: vi.fn(),
}) as unknown as ConstructionMarketRepository;

describe("generate BIM procurement takeoff use case", () => {
  it("persists extracted requirements as drafts without approving them", async () => {
    const save = vi.fn(async (requirement: BimMaterialRequirement) => requirement);
    const result = await generateBimProcurementTakeoff(input, repository(save));
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.persistedRequirements).toHaveLength(1);
    expect(result.persistedRequirements[0].status).toBe("draft");
    expect(result.persistenceFailures).toEqual([]);
  });

  it("returns persistence failures without hiding takeoff evidence", async () => {
    const save = vi.fn().mockRejectedValue(new Error("duplicate requirement"));
    const result = await generateBimProcurementTakeoff(input, repository(save));
    expect(result.takeoff.evidence).toHaveLength(1);
    expect(result.persistedRequirements).toEqual([]);
    expect(result.persistenceFailures).toEqual([{
      requirementId: "requirement-1",
      message: "duplicate requirement",
    }]);
  });
});
