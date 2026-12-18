import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import type {
  ProcurementDispatchOutboxRecord,
  ProcurementDispatchRepository,
  VerifiedSupplierDeliveryRoute,
} from "@/application/ports/ProcurementDispatchRepository";

export interface SupplierDeliveryRouteRepository {
  getVerifiedActiveRoute(supplierId: string): Promise<VerifiedSupplierDeliveryRoute | null>;
}

export interface QueueProcurementDispatchInput {
  idempotencyKey: string;
  dispatchId: string;
  ownerId: string;
  projectId: string;
  rfqId: string;
  requestedBy: string;
  requestedAt: string;
}

export interface QueueProcurementDispatchDependencies {
  requests: ProcurementRequestRepository;
  routes: SupplierDeliveryRouteRepository;
  dispatches: ProcurementDispatchRepository;
  authorize: (input: {
    actorId: string;
    ownerId: string;
    projectId: string;
    action: "procurement.rfq.dispatch";
  }) => Promise<boolean>;
}

/**
 * Queues an explicitly authorized RFQ dispatch in a transactional outbox.
 * It does not send email/EDI or mark the RFQ as delivered; a trusted worker
 * must process the outbox and persist provider receipts before sent status.
 */
export const queueProcurementDispatch = async (
  input: QueueProcurementDispatchInput,
  dependencies: QueueProcurementDispatchDependencies,
): Promise<ProcurementDispatchOutboxRecord> => {
  if (![input.idempotencyKey, input.dispatchId, input.ownerId, input.projectId,
    input.rfqId, input.requestedBy].every((value) => value.trim())) {
    throw new Error("Dispatch identity, scope, actor and idempotency key are required");
  }
  if (!Number.isFinite(Date.parse(input.requestedAt))) {
    throw new Error("Dispatch request timestamp must be valid");
  }
  const authorized = await dependencies.authorize({
    actorId: input.requestedBy,
    ownerId: input.ownerId,
    projectId: input.projectId,
    action: "procurement.rfq.dispatch",
  });
  if (!authorized) throw new Error("Actor is not authorized to dispatch RFQs in this project");

  const rfq = await dependencies.requests.getById(input.ownerId, input.projectId, input.rfqId);
  if (!rfq) throw new Error("RFQ draft was not found in this owner/project scope");
  if (rfq.status !== "draft" || rfq.sentAt !== null) {
    throw new Error("Only an unsent RFQ draft can enter the dispatch outbox");
  }
  if (!Number.isFinite(Date.parse(rfq.createdAt))) {
    throw new Error("RFQ creation timestamp must be valid");
  }
  if (Date.parse(input.requestedAt) < Date.parse(rfq.createdAt)) {
    throw new Error("RFQ cannot be dispatched before it was created");
  }
  const route = await dependencies.routes.getVerifiedActiveRoute(rfq.supplierId);
  if (!route || !route.active || route.supplierId !== rfq.supplierId ||
      !route.routeId.trim() || !Number.isFinite(Date.parse(route.verifiedAt)) ||
      Date.parse(route.verifiedAt) > Date.parse(input.requestedAt) ||
      (route.validUntil !== null && (!Number.isFinite(Date.parse(route.validUntil)) ||
        Date.parse(route.validUntil) < Date.parse(input.requestedAt)))) {
    throw new Error("A verified, active supplier delivery route is required");
  }

  return dependencies.dispatches.enqueue({
    idempotencyKey: input.idempotencyKey,
    dispatchId: input.dispatchId,
    ownerId: input.ownerId,
    projectId: input.projectId,
    requestedBy: input.requestedBy,
    requestedAt: input.requestedAt,
    route,
    rfqSnapshot: rfq,
  });
};
