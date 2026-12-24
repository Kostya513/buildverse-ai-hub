import type {
  ProcurementDeliveryProvider, ProcurementDeliveryResult,
} from "@/application/ports/ProcurementDispatchWorker";
import type { ProcurementDispatchChannel } from "@/application/ports/ProcurementDispatchRepository";

type AbortableResult<T> = { aborted: true } | { aborted: false; value: T };

/** Stops waiting promptly even when an injected adapter ignores AbortSignal. */
const awaitWithAbort = async <T>(
  operation: Promise<T>,
  signal?: AbortSignal,
): Promise<AbortableResult<T>> => {
  if (!signal) return { aborted: false, value: await operation };
  if (signal.aborted) return { aborted: true };

  let onAbort: (() => void) | undefined;
  const aborted = new Promise<AbortableResult<T>>((resolve) => {
    onAbort = () => resolve({ aborted: true });
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([
      operation.then((value): AbortableResult<T> => ({ aborted: false, value })),
      aborted,
    ]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
};

/**
 * Resolves opaque route references through a trusted secret/configuration
 * backend. Implementations must enforce tenant/supplier scope and must never
 * expose resolved values to browser-facing APIs or logs.
 */
export interface ProcurementProviderCredentialResolver {
  resolve(input: {
    providerConfigRef: string;
    routeId: string;
    channel: ProcurementDispatchChannel;
    supplierId: string;
    /** Resolver implementations should cancel remote secret lookups when aborted. */
    signal?: AbortSignal;
  }): Promise<Readonly<Record<string, string>> | null>;
}

export interface ProcurementProviderTransport {
  send(input: {
    dispatchId: string;
    idempotencyKey: string;
    routeId: string;
    supplierId: string;
    rfqSnapshot: Parameters<ProcurementDeliveryProvider["deliver"]>[0]["rfqSnapshot"];
    credentials: Readonly<Record<string, string>>;
    signal?: AbortSignal;
  }): Promise<ProcurementDeliveryResult>;
}

/**
 * Infrastructure boundary shared by protocol-specific supplier adapters.
 * It resolves credentials at delivery time and passes them only to the
 * configured route transport; concrete portal/email/EDI protocols remain separate.
 *
 * Abort stops local waiting even if an adapter is not cooperative. It cannot
 * prove that a remote side effect did not happen; transports must honor the
 * signal where possible and deduplicate retries with the stable idempotency key.
 */
export class ResolvedProcurementDeliveryProvider implements ProcurementDeliveryProvider {
  constructor(
    readonly channel: ProcurementDispatchChannel,
    private readonly credentials: ProcurementProviderCredentialResolver,
    private readonly transport: ProcurementProviderTransport,
  ) {}

  async deliver(input: Parameters<ProcurementDeliveryProvider["deliver"]>[0]): Promise<ProcurementDeliveryResult> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.providerConfigRef) ||
        !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.routeId)) {
      return { ok: false, retryable: false, errorCode: "INVALID_PROVIDER_CONFIG_REFERENCE" };
    }
    if (input.signal?.aborted) {
      return { ok: false, retryable: true, errorCode: "DELIVERY_ABORTED" };
    }

    const credentialResult = await awaitWithAbort(this.credentials.resolve({
      providerConfigRef: input.providerConfigRef,
      routeId: input.routeId,
      channel: this.channel,
      supplierId: input.supplierId,
      signal: input.signal,
    }), input.signal);
    if (credentialResult.aborted) {
      return { ok: false, retryable: true, errorCode: "DELIVERY_ABORTED" };
    }
    if (input.signal?.aborted) {
      return { ok: false, retryable: true, errorCode: "DELIVERY_ABORTED" };
    }
    const resolved = credentialResult.value;
    if (!resolved || Object.keys(resolved).length === 0 ||
        Object.entries(resolved).some(([key, value]) => !key.trim() || typeof value !== "string" || !value.trim())) {
      return { ok: false, retryable: false, errorCode: "PROVIDER_CREDENTIALS_UNAVAILABLE" };
    }

    const transportResult = await awaitWithAbort(this.transport.send({
      dispatchId: input.dispatchId,
      idempotencyKey: input.idempotencyKey,
      routeId: input.routeId,
      supplierId: input.supplierId,
      rfqSnapshot: input.rfqSnapshot,
      credentials: resolved,
      signal: input.signal,
    }), input.signal);
    if (transportResult.aborted) {
      return { ok: false, retryable: true, errorCode: "DELIVERY_ABORTED" };
    }
    if (input.signal?.aborted) {
      return { ok: false, retryable: true, errorCode: "DELIVERY_ABORTED" };
    }
    return transportResult.value;
  }
}
