import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import {
  assertValidProductSpecificationSnapshot,
  type ProductSpecificationSnapshot,
} from "@/domain/market/CatalogueSnapshot";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
interface Options { storage?: StorageLike; storageKey?: string }
interface SnapshotState { snapshots: ProductSpecificationSnapshot[] }
const emptyState = (): SnapshotState => ({ snapshots: [] });
const browserStorage: StorageLike | undefined =
  typeof localStorage === "undefined" ? undefined : localStorage;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isSnapshotState = (value: unknown): value is SnapshotState =>
  isRecord(value) && Array.isArray(value.snapshots);

/** Local prototype. Snapshot IDs and product/version pairs are immutable and cannot be overwritten. */
export class LocalProductCatalogueSnapshotRepository implements ProductCatalogueSnapshotRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private memory = emptyState();

  constructor(options: Options = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-product-catalogue-snapshots:v1";
  }

  private read(): SnapshotState {
    if (!this.storage) return clone(this.memory);
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return emptyState();
    try {
      const parsed: unknown = JSON.parse(raw);
      return isSnapshotState(parsed) ? parsed : emptyState();
    } catch {
      return emptyState();
    }
  }

  private write(state: SnapshotState): void {
    const serialized = JSON.stringify(state);
    this.storage?.setItem(this.storageKey, serialized);
    this.memory = clone(state);
  }

  async getById(snapshotId: string): Promise<ProductSpecificationSnapshot | null> {
    const snapshot = this.read().snapshots.find((item) => item.id === snapshotId);
    return snapshot ? clone(snapshot) : null;
  }

  async getLatestForProduct(productId: string): Promise<ProductSpecificationSnapshot | null> {
    const snapshot = this.read().snapshots
      .filter((item) => item.productId === productId)
      .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt) ||
        b.catalogueVersion.localeCompare(a.catalogueVersion) || b.id.localeCompare(a.id))[0];
    return snapshot ? clone(snapshot) : null;
  }

  async saveImmutable(snapshot: ProductSpecificationSnapshot): Promise<ProductSpecificationSnapshot> {
    assertValidProductSpecificationSnapshot(snapshot);
    const state = this.read();
    if (state.snapshots.some((item) => item.id === snapshot.id)) {
      throw new Error("Catalogue snapshot id already exists; snapshots are immutable");
    }
    if (state.snapshots.some((item) =>
      item.productId === snapshot.productId && item.catalogueVersion === snapshot.catalogueVersion
    )) {
      throw new Error("Product catalogue version already exists; create a new version for changed data");
    }
    const stored = clone(snapshot);
    this.write({ snapshots: [...state.snapshots, stored] });
    return clone(stored);
  }
}
