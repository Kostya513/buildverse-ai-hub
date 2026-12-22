import { describe, expect, it, vi } from "vitest";
import { ResolvedProcurementDeliveryProvider } from "./ResolvedProcurementDeliveryProvider";

const deliveryInput = {
  dispatchId: "dispatch-1",
  idempotencyKey: "rfq-1-send-1",
  routeId: "route-1",
  providerConfigRef: "supplier-1.edi.config",
  supplierId: "supplier-1",
  rfqSnapshot: {
    id: "rfq-1", ownerId: "owner-1", projectId: "project-1",
    supplierId: "supplier-1", currency: "EUR", status: "draft" as const, lines: [],
    createdAt: "2026-12-22T20:00:00.000Z", createdBy: "owner-1",
    sentAt: null, notes: "",
  },
};

describe("ResolvedProcurementDeliveryProvider", () => {
  it("resolves route-scoped credentials and forwards the exact route to transport", async () => {
    const resolve = vi.fn(async () => ({ apiToken: "secret-token" }));
    const send = vi.fn(async () => ({
      ok: true as const,
      receipt: { providerMessageId: "remote-123", acceptedAt: "2026-12-22T20:00:00.000Z", channel: "edi" as const },
    }));
    const provider = new ResolvedProcurementDeliveryProvider("edi", { resolve }, { send });
    await expect(provider.deliver(deliveryInput)).resolves.toMatchObject({ ok: true });
    expect(resolve).toHaveBeenCalledWith({
      providerConfigRef: "supplier-1.edi.config", routeId: "route-1",
      channel: "edi", supplierId: "supplier-1",
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      dispatchId: "dispatch-1", idempotencyKey: "rfq-1-send-1", routeId: "route-1",
      credentials: { apiToken: "secret-token" },
    }));
  });

  it("fails closed when the secret or route reference is malformed", async () => {
    const resolve = vi.fn(async () => ({ apiToken: "secret-token" }));
    const send = vi.fn();
    const provider = new ResolvedProcurementDeliveryProvider("edi", { resolve }, { send } as never);
    await expect(provider.deliver({ ...deliveryInput, providerConfigRef: "../secret" })).resolves.toEqual({
      ok: false, retryable: false, errorCode: "INVALID_PROVIDER_CONFIG_REFERENCE",
    });
    await expect(provider.deliver({ ...deliveryInput, routeId: "../other-route" })).resolves.toEqual({
      ok: false, retryable: false, errorCode: "INVALID_PROVIDER_CONFIG_REFERENCE",
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("fails closed when credentials are absent or empty", async () => {
    const resolve = vi.fn(async () => null);
    const send = vi.fn();
    const provider = new ResolvedProcurementDeliveryProvider("edi", { resolve }, { send } as never);
    await expect(provider.deliver(deliveryInput)).resolves.toEqual({
      ok: false, retryable: false, errorCode: "PROVIDER_CREDENTIALS_UNAVAILABLE",
    });
    expect(send).not.toHaveBeenCalled();
  });
});
