import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import { isValidIfcGlobalId } from "@/domain/bim/BimModel";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
interface Options { storage?: StorageLike; storageKey?: string }
interface RequestState { requests: ProcurementRequest[] }
const emptyState = (): RequestState => ({ requests: [] });
const browserStorage: StorageLike | undefined =
  typeof localStorage === "undefined" ? undefined : localStorage;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isRequestState = (value: unknown): value is RequestState =>
  isRecord(value) && Array.isArray(value.requests);

const assertValidDraft = (request: ProcurementRequest): void => {
  const required = [request.id, request.ownerId, request.projectId, request.supplierId,
    request.currency, request.createdBy];
  if (required.some((value) => !value.trim())) {
    throw new Error("RFQ identity, scope, supplier, currency and creator are required");
  }
  if (request.status !== "draft" || request.sentAt !== null) {
    throw new Error("Only unsent RFQ drafts can be created in this repository");
  }
  if (!/^[A-Z]{3}$/.test(request.currency)) throw new Error("RFQ currency must be an ISO 4217 code");
  if (Number.isNaN(Date.parse(request.createdAt))) throw new Error("RFQ createdAt must be a valid timestamp");
  if (!Array.isArray(request.lines) || request.lines.length === 0) {
    throw new Error("RFQ draft must contain at least one line");
  }
  const requirementIds = new Set<string>();
  const lineIds = new Set<string>();
  for (const line of request.lines) {
    if (!line.requirementId.trim() || requirementIds.has(line.requirementId)) {
      throw new Error("RFQ requirement IDs must be non-empty and unique");
    }
    requirementIds.add(line.requirementId);
    if (line.id) {
      if (lineIds.has(line.id)) throw new Error("RFQ line IDs must be unique");
      lineIds.add(line.id);
    }
    if (!isValidIfcGlobalId(line.elementGlobalId)) throw new Error("RFQ line must reference a valid IFC GlobalId");
    if (!line.productId.trim() || !line.offerId.trim() || line.supplierId !== request.supplierId) {
      throw new Error("RFQ line product, offer and supplier must be identified and consistent");
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0 ||
        !Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0 ||
        !line.unit.trim() || line.currency !== request.currency) {
      throw new Error("RFQ line quantity, price, unit and currency are invalid");
    }
    if (line.estimatedSubtotalMinor !== undefined &&
        (!Number.isSafeInteger(line.estimatedSubtotalMinor) || line.estimatedSubtotalMinor < 0)) {
      throw new Error("RFQ line estimated subtotal must be a non-negative safe integer");
    }
  }
};

/** Local prototype only; creates immutable unsent RFQ records and returns detached copies. */
export class LocalProcurementRequestRepository implements ProcurementRequestRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private memory = emptyState();

  constructor(options: Options = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-procurement-requests:v1";
  }

  private read(): RequestState {
    if (!this.storage) return clone(this.memory);
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return emptyState();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRequestState(parsed)) throw new Error("Stored RFQ state is invalid; refusing to overwrite it");
      return parsed;
    } catch (error) {
      if (error instanceof Error && error.message.includes("refusing to overwrite")) throw error;
      throw new Error("Stored RFQ state is unreadable; refusing to overwrite it");
    }
  }

  private write(state: RequestState): void {
    const serialized = JSON.stringify(state);
    this.storage?.setItem(this.storageKey, serialized);
    this.memory = clone(state);
  }

  async createDraft(request: ProcurementRequest): Promise<ProcurementRequest> {
    assertValidDraft(request);
    const state = this.read();
    if (state.requests.some((item) => item.id === request.id)) {
      throw new Error("RFQ draft ID already exists; existing requests cannot be overwritten");
    }
    const stored = clone(request);
    this.write({ requests: [...state.requests, stored] });
    return clone(stored);
  }

  async getById(ownerId: string, projectId: string, requestId: string): Promise<ProcurementRequest | null> {
    const request = this.read().requests.find((item) =>
      item.id === requestId && item.ownerId === ownerId && item.projectId === projectId
    );
    return request ? clone(request) : null;
  }

  async list(ownerId: string, projectId: string): Promise<ProcurementRequest[]> {
    return clone(this.read().requests.filter((item) =>
      item.ownerId === ownerId && item.projectId === projectId
    ));
  }
}
