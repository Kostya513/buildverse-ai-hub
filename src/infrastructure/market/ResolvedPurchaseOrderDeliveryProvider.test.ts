import { describe, expect, it, vi } from "vitest";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";
import { ResolvedPurchaseOrderDeliveryProvider } from "./ResolvedPurchaseOrderDeliveryProvider";

const route: VerifiedSupplierDeliveryRoute = {
  supplierId: "supplier-1", routeId: "route-1", channel: "edi",
  verifiedAt: "2026-12-26T10:00:00.000Z", validUntil: null, active: true,
  providerConfigRef: "supplier-1.edi.production",
};
const order: PurchaseOrder = {
  id: "po-1", ownerId: "owner-1", projectId: "project-1", rfqId: "rfq-1",
  quoteId: "quote-1", supplierId: "supplier-1", currency: "EUR",
  status: "approved_pending_dispatch", approvedAt: "2026-12-26T10:30:00.000Z",
  approvedBy: "buyer-1", approvalRationale: "Human approval after commercial review.",
  rfqSnapshot: {} as PurchaseOrder["rfqSnapshot"],
  quoteSnapshot: {} as PurchaseOrder["quoteSnapshot"],
  assessmentSnapshot: {} as PurchaseOrder["assessmentSnapshot"],
};
const input = { dispatchId: "po-dispatch-1", idempotencyKey: "po-1", route, orderSnapshot: order };
const accepted = {
  outcome: "accepted" as const,
  receipt: { providerMessageId: "supplier-receipt-1", acceptedAt: "2026-12-26T11:00:00.000Z", channel: "edi" as const },
};

describe("ResolvedPurchaseOrderDeliveryProvider", () => {
  it("resolves tenant/project/supplier-scoped credentials and sends immutable order snapshot", async () => {
    const resolve = vi.fn(async () => ({ accessToken: "secret" }));
    const send = vi.fn(async () => accepted);
    const provider = new ResolvedPurchaseOrderDeliveryProvider("edi", { resolve }, { send });
    await expect(provider.deliver(input)).resolves.toEqual(accepted);
    expect(resolve).toHaveBeenCalledWith({
      ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
      routeId: "route-1", channel: "edi", providerConfigRef: "supplier-1.edi.production",
      signal: undefined,
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      dispatchId: "po-dispatch-1", idempotencyKey: "po-1",
      ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
      orderSnapshot: order, credentials: { accessToken: "secret" },
    }));
  });

  it("fails closed for mismatched channel, supplier or unapproved order", async () => {
    const resolve = vi.fn(async () => ({ accessToken: "secret" }));
    const send = vi.fn(async () => accepted);
    const provider = new ResolvedPurchaseOrderDeliveryProvider("edi", { resolve }, { send });
    await expect(provider.deliver({ ...input, route: { ...route, channel: "email_gateway" } })).resolves.toMatchObject({
      outcome: "rejected_before_send", errorCode: "INVALID_PURCHASE_ORDER_ROUTE_OR_SNAPSHOT",
    });
    await expect(provider.deliver({ ...input, route: { ...route, supplierId: "other" } })).resolves.toMatchObject({
      outcome: "rejected_before_send",
    });
    await expect(provider.deliver({ ...input, orderSnapshot: { ...order, status: "wrong" } as never })).resolves.toMatchObject({
      outcome: "rejected_before_send",
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("does not send if the credential lookup is cancelled", async () => {
    const controller = new AbortController();
    const resolve = vi.fn(() => new Promise<Readonly<Record<string,string>>>(() => undefined));
    const send = vi.fn();
    const provider = new ResolvedPurchaseOrderDeliveryProvider("edi", { resolve }, { send } as never);
    const delivery = provider.deliver({ ...input, signal: controller.signal });
    controller.abort();
    await expect(delivery).resolves.toEqual({ outcome: "unknown", errorCode: "DELIVERY_ABORTED" });
    expect(send).not.toHaveBeenCalled();
  });

  it("quarantines malformed or mismatched transport receipts", async () => {
    const resolve = vi.fn(async () => ({ accessToken: "secret" }));
    const send = vi.fn(async () => ({ outcome: "accepted", receipt: { ...accepted.receipt, channel: "email_gateway" } } as never));
    const provider = new ResolvedPurchaseOrderDeliveryProvider("edi", { resolve }, { send });
    await expect(provider.deliver(input)).resolves.toEqual({
      outcome: "unknown", errorCode: "INVALID_PROVIDER_RECEIPT",
    });
  });

  it("does not expose missing credentials to the transport", async () => {
    const resolve = vi.fn(async () => null);
    const send = vi.fn();
    const provider = new ResolvedPurchaseOrderDeliveryProvider("edi", { resolve }, { send } as never);
    await expect(provider.deliver(input)).resolves.toEqual({
      outcome: "rejected_before_send", errorCode: "PROVIDER_CREDENTIALS_UNAVAILABLE",
    });
    expect(send).not.toHaveBeenCalled();
  });
});
