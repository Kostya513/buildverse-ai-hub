// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assertValidBimProductAssignment, type BimProductAssignment } from "./BimProductAssignment";

const assignment = (overrides: Partial<BimProductAssignment> = {}): BimProductAssignment => ({
  id: "assignment-1",
  ownerId: "owner-1",
  projectId: "project-1",
  modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
  productId: "catalog-product-42",
  catalogueVersion: "2026-12",
  specificationSnapshotId: "snapshot-42-v3",
  quantity: 18.5,
  unit: "m2",
  status: "proposed",
  proposedBy: "designer-1",
  createdAt: "2026-12-18T12:00:00.000Z",
  ...overrides,
});

describe("BIM product assignment invariants", () => {
  it("accepts a proposed assignment pinned to a catalogue version and specification snapshot", () => {
    expect(() => assertValidBimProductAssignment(assignment())).not.toThrow();
  });

  it("requires a valid IFC element identity and catalogue product reference", () => {
    expect(() => assertValidBimProductAssignment(assignment({ elementGlobalId: "wall-1" })))
      .toThrow("valid IFC GlobalId");
    expect(() => assertValidBimProductAssignment(assignment({ productId: " " })))
      .toThrow("Product id is required");
  });

  it("rejects zero, negative and non-finite quantities", () => {
    expect(() => assertValidBimProductAssignment(assignment({ quantity: 0 }))).toThrow("positive finite");
    expect(() => assertValidBimProductAssignment(assignment({ quantity: Number.POSITIVE_INFINITY })))
      .toThrow("positive finite");
  });

  it("requires explicit approver and timestamp before approval", () => {
    expect(() => assertValidBimProductAssignment(assignment({ status: "approved" })))
      .toThrow("approver and ISO approval timestamp");
    expect(() => assertValidBimProductAssignment(assignment({
      status: "approved", approvedBy: "engineer-1", approvedAt: "2026-12-18T13:00:00.000Z",
    }))).not.toThrow();
  });

  it("requires a reason to reject and prevents approval metadata on rejected assignments", () => {
    expect(() => assertValidBimProductAssignment(assignment({ status: "rejected" })))
      .toThrow("requires a reason");
    expect(() => assertValidBimProductAssignment(assignment({
      status: "rejected", rejectionReason: "Technical performance is insufficient",
    }))).not.toThrow();
  });

  it("does not allow approval data on a proposed assignment", () => {
    expect(() => assertValidBimProductAssignment(assignment({
      approvedBy: "engineer-1", approvedAt: "2026-12-18T13:00:00.000Z",
    }))).toThrow("cannot contain approval or rejection data");
  });
});
