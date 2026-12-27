export interface SupplierCatalogueEntry {
  entryId: string;
  supplierId: string;
  productId: string;
  supplierSku: string | null;
  catalogueStatus: "draft" | "published" | "withdrawn";
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  withdrawnAt: string | null;
}

export interface SupplierCatalogueRepository {
  listEntries(supplierId: string, actorUserId: string): Promise<SupplierCatalogueEntry[]>;
  createDraft(input: {
    supplierId: string; productId: string; supplierSku: string | null; actorUserId: string;
    idempotencyKey: string; payloadSha256: string; now: string;
  }): Promise<{ entry: SupplierCatalogueEntry; replayed: boolean }>;
  updateDraft(input: {
    supplierId: string; entryId: string; supplierSku: string | null; actorUserId: string;
    idempotencyKey: string; payloadSha256: string; now: string;
  }): Promise<{ entry: SupplierCatalogueEntry; replayed: boolean }>;
  publishDraft(input: { supplierId:string; entryId:string; actorUserId:string; idempotencyKey:string; payloadSha256:string; now:string }): Promise<{entry:SupplierCatalogueEntry;replayed:boolean}>;
}
