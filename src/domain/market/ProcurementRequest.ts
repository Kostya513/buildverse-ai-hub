export interface ProcurementRequestLine {
  id: string;
  requirementId: string;
  elementGlobalId: string;
  productId: string;
  offerId: string;
  description: string;
  quantity: number;
  unit: string;
  unitPriceMinor: number;
  estimatedSubtotalMinor: number;
  currency: string;
}

export interface ProcurementRequest {
  id: string;
  ownerId: string;
  projectId: string;
  supplierId: string;
  currency: string;
  status: "draft" | "approved_to_send" | "sent" | "closed" | "cancelled";
  lines: ProcurementRequestLine[];
  createdAt: string;
  createdBy: string;
  sentAt: null;
  notes: string;
}
