import type { ProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";

/** Immutable catalogue snapshot store. Implementations must reject overwrites. */
export interface ProductCatalogueSnapshotRepository {
  getById(snapshotId: string): Promise<ProductSpecificationSnapshot | null>;
  getLatestForProduct(productId: string): Promise<ProductSpecificationSnapshot | null>;
  saveImmutable(snapshot: ProductSpecificationSnapshot): Promise<ProductSpecificationSnapshot>;
}
