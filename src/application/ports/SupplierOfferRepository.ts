export interface SupplierOfferDraft {
  id: string;
  supplierId: string;
  productId: string;
  sourceType: "supplier_feed" | "manufacturer_catalog" | "manual_quote";
  sourceReference: string;
  observedAt: string;
  validUntil: string;
  priceMinor: number;
  currency: string;
  unit: string;
  taxRatePercent: number | null;
  taxIncluded: boolean;
  availability: "in_stock" | "limited" | "on_order" | "out_of_stock" | "unknown";
  leadTimeDays: number | null;
  deliveryRegion: string;
  deliveryTerms: string | null;
  verificationStatus: "unverified" | "supplier_confirmed" | "transaction_verified";
  publicationStatus: "draft" | "published" | "withdrawn";
  revisionRootOfferId?: string;
  revisionOfOfferId?: string | null;
  revisionNumber?: number;
  revisionReason?: string | null;
}

export interface AuthorizedSupplierSummary { id:string; legalName:string; displayName:string; }

export interface SupplierOfferRepository {
  listAuthorizedSuppliers(actorUserId:string):Promise<AuthorizedSupplierSummary[]>;
  listOffers(supplierId: string, actorUserId: string): Promise<SupplierOfferDraft[]>;
  withdrawPublished(input: { supplierId:string; offerId:string; actorUserId:string; idempotencyKey:string; payloadSha256:string; now:string }): Promise<{offer:SupplierOfferDraft;replayed:boolean}>;
  publishDraft(input: { supplierId:string; offerId:string; actorUserId:string; idempotencyKey:string; payloadSha256:string; now:string }): Promise<{offer:SupplierOfferDraft;replayed:boolean}>;
  confirmDraft(input: { supplierId:string; offerId:string; actorUserId:string; idempotencyKey:string; payloadSha256:string; now:string }): Promise<{offer:SupplierOfferDraft;replayed:boolean}>;
  createRevision(input: {supplierId:string;predecessorOfferId:string;reason:string;sourceType:SupplierOfferDraft["sourceType"];sourceReference:string;validUntil:string;priceMinor:number;currency:string;unit:string;taxRatePercent:number|null;taxIncluded:boolean;availability:SupplierOfferDraft["availability"];leadTimeDays:number|null;deliveryRegion:string;deliveryTerms:string|null;actorUserId:string;idempotencyKey:string;payloadSha256:string;now:string;}):Promise<{offer:SupplierOfferDraft;replayed:boolean}>;
  createDraft(input: {
    supplierId: string; productId: string;
    sourceType: SupplierOfferDraft["sourceType"]; sourceReference: string;
    validUntil: string; priceMinor: number; currency: string; unit: string;
    taxRatePercent: number | null; taxIncluded: boolean;
    availability: SupplierOfferDraft["availability"]; leadTimeDays: number | null;
    deliveryRegion: string; deliveryTerms: string | null;
    actorUserId: string; idempotencyKey: string; payloadSha256: string; now: string;
  }): Promise<{ offer: SupplierOfferDraft; replayed: boolean }>;
}
