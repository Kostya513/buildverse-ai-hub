import type {
  PurchaseOrderDeliveryProvider,
  PurchaseOrderDeliveryResult,
} from "@/application/ports/PurchaseOrderDispatchWorker";
import type { ProcurementDispatchChannel, VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";

type Abortable<T> = { aborted: true } | { aborted: false; value: T };

const awaitWithAbort = async <T>(operation: Promise<T>, signal?: AbortSignal): Promise<Abortable<T>> => {
  if (!signal) return { aborted: false, value: await operation };
  if (signal.aborted) return { aborted: true };
  let listener: (() => void) | undefined;
  const aborted = new Promise<Abortable<T>>(resolve => {
    listener = () => resolve({ aborted: true });
    signal.addEventListener("abort", listener, { once: true });
  });
  try {
    return await Promise.race([
      operation.then(value => ({ aborted: false as const, value })),
      aborted,
    ]);
  } finally {
    if (listener) signal.removeEventListener("abort", listener);
  }
};

/** Resolves opaque references only inside a trusted server-side secret manager. */
export interface PurchaseOrderProviderCredentialResolver {
  resolve(input: {
    ownerId: string;
    projectId: string;
    supplierId: string;
    routeId: string;
    channel: ProcurementDispatchChannel;
    providerConfigRef: string;
    signal?: AbortSignal;
  }): Promise<Readonly<Record<string, string>> | null>;
}

/** A channel-specific trusted adapter must verify the remote response before returning accepted. */
export interface PurchaseOrderProviderTransport {
  send(input: {
    dispatchId: string;
    idempotencyKey: string;
    ownerId: string;
    projectId: string;
    supplierId: string;
    route: VerifiedSupplierDeliveryRoute;
    orderSnapshot: PurchaseOrder;
    credentials: Readonly<Record<string, string>>;
    signal?: AbortSignal;
  }): Promise<PurchaseOrderDeliveryResult>;
}

/**
 * Shared security boundary for supplier portal, email gateway and EDI adapters.
 * It does not implement a vendor protocol or manufacture delivery receipts.
 */
export class ResolvedPurchaseOrderDeliveryProvider implements PurchaseOrderDeliveryProvider {
  constructor(
    readonly channel: ProcurementDispatchChannel,
    private readonly credentials: PurchaseOrderProviderCredentialResolver,
    private readonly transport: PurchaseOrderProviderTransport,
  ) {}

  async deliver(input: Parameters<PurchaseOrderDeliveryProvider["deliver"]>[0]): Promise<PurchaseOrderDeliveryResult> {
    const { route, orderSnapshot } = input;
    const validRef = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
    if (!input.dispatchId.trim() || !input.idempotencyKey.trim() ||
        !validRef.test(route.providerConfigRef) || !validRef.test(route.routeId) ||
        route.channel !== this.channel || route.routeId !== input.route.routeId ||
        !route.active || route.supplierId !== orderSnapshot.supplierId ||
        !orderSnapshot.id.trim() || !orderSnapshot.ownerId.trim() || !orderSnapshot.projectId.trim() ||
        orderSnapshot.status !== "approved_pending_dispatch") {
      return { outcome: "rejected_before_send", errorCode: "INVALID_PURCHASE_ORDER_ROUTE_OR_SNAPSHOT" };
    }
    if (input.signal?.aborted) return { outcome: "unknown", errorCode: "DELIVERY_ABORTED" };

    const credentialResult = await awaitWithAbort(this.credentials.resolve({
      ownerId: orderSnapshot.ownerId,
      projectId: orderSnapshot.projectId,
      supplierId: orderSnapshot.supplierId,
      routeId: route.routeId,
      channel: this.channel,
      providerConfigRef: route.providerConfigRef,
      signal: input.signal,
    }), input.signal);
    if (credentialResult.aborted) {
      return { outcome: "unknown", errorCode: "DELIVERY_ABORTED" };
    }
    if (input.signal?.aborted) {
      return { outcome: "unknown", errorCode: "DELIVERY_ABORTED" };
    }
    const resolved = credentialResult.value;
    if (!resolved || Object.keys(resolved).length === 0 ||
        Object.entries(resolved).some(([key, value]) => !key.trim() || typeof value !== "string" || !value.trim())) {
      return { outcome: "rejected_before_send", errorCode: "PROVIDER_CREDENTIALS_UNAVAILABLE" };
    }

    const transportResult = await awaitWithAbort(this.transport.send({
      dispatchId: input.dispatchId,
      idempotencyKey: input.idempotencyKey,
      ownerId: orderSnapshot.ownerId,
      projectId: orderSnapshot.projectId,
      supplierId: orderSnapshot.supplierId,
      route,
      orderSnapshot,
      credentials: resolved,
      signal: input.signal,
    }), input.signal);
    if (transportResult.aborted) {
      return { outcome: "unknown", errorCode: "DELIVERY_ABORTED" };
    }
    if (input.signal?.aborted) {
      return { outcome: "unknown", errorCode: "DELIVERY_ABORTED" };
    }
    const result = transportResult.value;
    if (!result || typeof result !== "object") {
      return { outcome: "unknown", errorCode: "INVALID_PROVIDER_RESPONSE" };
    }
    if (result.outcome === "accepted") {
      const receipt = result.receipt;
      if (!receipt || typeof receipt.providerMessageId !== "string" || !receipt.providerMessageId.trim() ||
          typeof receipt.acceptedAt !== "string" || !Number.isFinite(Date.parse(receipt.acceptedAt)) ||
          receipt.channel !== this.channel) {
        return { outcome: "unknown", errorCode: "INVALID_PROVIDER_RECEIPT" };
      }
    } else if ((result.outcome === "unknown" || result.outcome === "rejected_before_send") &&
      typeof result.errorCode === "string" && result.errorCode.trim()) {
      return result;
    } else {
      return { outcome: "unknown", errorCode: "INVALID_PROVIDER_RESPONSE" };
    }
    return result;
  }
}
