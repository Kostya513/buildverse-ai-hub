// @vitest-environment node
import { describe, expect, it } from "vitest";
import { queueProcurementDispatch } from "./QueueProcurementDispatch";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { ProcurementDispatchCommand, ProcurementDispatchOutboxRecord } from "@/application/ports/ProcurementDispatchRepository";

const rfq: ProcurementRequest = {
  id: "rfq-1", ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
  currency: "EUR", status: "draft", createdAt: "2026-12-19T09:00:00.000Z",
  createdBy: "buyer-1", sentAt: null, notes: "",
  lines: [{
    id: "line-1", requirementId: "req-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
    productId: "product-1", offerId: "offer-1", supplierId: "supplier-1",
    quantity: 10, unit: "m3", unitPriceMinor: 15000, currency: "EUR",
  }],
};
const input = {
  idempotencyKey: "dispatch:rfq-1:v1", dispatchId: "dispatch-1", ownerId: "owner-1",
  projectId: "project-1", rfqId: "rfq-1", requestedBy: "buyer-1",
  requestedAt: "2026-12-19T10:00:00.000Z",
};
const setup = (options: { authorized?: boolean; route?: boolean; request?: ProcurementRequest | null } = {}) => {
  const commands: ProcurementDispatchCommand[] = [];
  return {
    commands,
    dependencies: {
      requests: { async getById() { return options.request === undefined ? rfq : options.request; }, async createDraft(value: ProcurementRequest) { return value; }, async list() { return []; } },
      routes: { async getVerifiedActiveRoute() {
        return options.route === false ? null : {
          supplierId: "supplier-1", routeId: "route-1", channel: "supplier_portal" as const,
          verifiedAt: "2026-12-18T12:00:00.000Z", validUntil: "2027-01-01T00:00:00.000Z", active: true,
          providerConfigRef: "test-provider:route-1",
        };
      } },
      dispatches: { async enqueue(command: ProcurementDispatchCommand): Promise<ProcurementDispatchOutboxRecord> {
        commands.push(command);
        return { ...command, status: "queued" };
      } },
      async authorize() { return options.authorized ?? true; },
    },
  };
};

describe("queueProcurementDispatch", () => {
  it("authorizes and atomically enqueues an immutable RFQ snapshot", async () => {
    const { commands, dependencies } = setup();
    const result = await queueProcurementDispatch(input, dependencies);
    expect(result.status).toBe("queued");
    expect(result.rfqSnapshot).toEqual(rfq);
    expect(commands).toHaveLength(1);
  });

  it("rejects unauthorized dispatch before reading or queuing", async () => {
    const { commands, dependencies } = setup({ authorized: false });
    await expect(queueProcurementDispatch(input, dependencies)).rejects.toThrow("not authorized");
    expect(commands).toHaveLength(0);
  });

  it("requires a verified active supplier route", async () => {
    const { commands, dependencies } = setup({ route: false });
    await expect(queueProcurementDispatch(input, dependencies)).rejects.toThrow("verified, active supplier");
    expect(commands).toHaveLength(0);
  });

  it("rejects expired supplier delivery route verification", async () => {
    const { commands, dependencies } = setup();
    dependencies.routes.getVerifiedActiveRoute = async () => ({
      supplierId: "supplier-1", routeId: "route-1", channel: "supplier_portal",
      verifiedAt: "2026-12-18T12:00:00.000Z", validUntil: "2026-12-18T23:59:59.000Z", active: true,
      providerConfigRef: "test-provider:route-1",
    });
    await expect(queueProcurementDispatch(input, dependencies)).rejects.toThrow("verified, active supplier");
    expect(commands).toHaveLength(0);
  });

  it("rejects an invalid persisted RFQ creation timestamp", async () => {
    const { commands, dependencies } = setup({ request: { ...rfq, createdAt: "invalid" } });
    await expect(queueProcurementDispatch(input, dependencies)).rejects.toThrow("RFQ creation timestamp");
    expect(commands).toHaveLength(0);
  });

  it("rejects dispatch timestamps before RFQ creation", async () => {
    const { commands, dependencies } = setup();
    await expect(queueProcurementDispatch({
      ...input, requestedAt: "2026-12-19T08:00:00.000Z",
    }, dependencies)).rejects.toThrow("before it was created");
    expect(commands).toHaveLength(0);
  });
});
