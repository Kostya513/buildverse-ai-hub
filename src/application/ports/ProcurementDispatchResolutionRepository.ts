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
  status: "pending_second_approval" | "resolved";
  dispatchId: string;
  decision: ProcurementDispatchManualResolution["decision"];
  requestedBy: string;
  confirmedBy: string | null;
  resultingState: "delivery_unknown" | "delivered" | "queued";
}

/**
 * Requires two distinct active project owners/admins to attest to the same
 * evidence and decision before a quarantined RFQ can leave delivery_unknown.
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
