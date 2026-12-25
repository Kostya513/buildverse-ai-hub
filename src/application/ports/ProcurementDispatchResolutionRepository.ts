import type { ProcurementDeliveryReceipt } from "./ProcurementDispatchWorker";

export type ProcurementDispatchManualResolution =
  | {
      decision: "confirm_delivered";
      evidenceReference: string;
      receipt: ProcurementDeliveryReceipt;
    }
  | {
      decision: "confirm_not_delivered";
      evidenceReference: string;
      receipt?: never;
    };

export interface ProcurementDispatchResolutionResult {
  status: "pending_second_approval" | "awaiting_provider_verification";
  dispatchId: string;
  decision: ProcurementDispatchManualResolution["decision"];
  requestedBy: string;
  confirmedBy: string | null;
  resultingState: "delivery_unknown";
}

/**
 * Requires two distinct active project owners/admins to attest to the same
 * evidence and decision without changing the quarantined RFQ state. Only a trusted provider verifier may resolve delivery_unknown.
 */
export interface ProcurementDispatchResolutionRepository {
  submitApproval(input: {
    dispatchId: string;
    ownerId: string;
    projectId: string;
    actorId: string;
    resolution: ProcurementDispatchManualResolution;
    occurredAt: string;
  }): Promise<ProcurementDispatchResolutionResult>;
}
