import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import {
  assertValidBimProductAssignment,
  type BimProductAssignment,
} from "@/domain/bim/BimProductAssignment";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
interface Options {
  storage?: StorageLike;
  storageKey?: string;
}
interface AssignmentState { assignments: BimProductAssignment[] }
const emptyState = (): AssignmentState => ({ assignments: [] });
const browserStorage: StorageLike | undefined =
  typeof localStorage === "undefined" ? undefined : localStorage;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isState = (value: unknown): value is AssignmentState =>
  typeof value === "object" && value !== null &&
  Array.isArray((value as Record<string, unknown>).assignments);

export class LocalBimProductAssignmentRepository implements BimProductAssignmentRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private memory = emptyState();

  constructor(options: Options = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-bim-product-assignments:v1";
  }

  private read(): AssignmentState {
    if (!this.storage) return clone(this.memory);
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return emptyState();
    try {
      const parsed: unknown = JSON.parse(raw);
      return isState(parsed) ? parsed : emptyState();
    } catch {
      return emptyState();
    }
  }

  private write(state: AssignmentState): void {
    this.memory = clone(state);
    this.storage?.setItem(this.storageKey, JSON.stringify(state));
  }

  async create(assignment: BimProductAssignment): Promise<BimProductAssignment> {
    assertValidBimProductAssignment(assignment);
    const state = this.read();
    if (state.assignments.some((item) => item.id === assignment.id)) {
      throw new Error("BIM product assignment id already exists; assignment records are immutable");
    }
    const stored = clone(assignment);
    this.write({ assignments: [stored, ...state.assignments] });
    return clone(stored);
  }

  async getById(ownerId: string, projectId: string, assignmentId: string): Promise<BimProductAssignment | null> {
    const item = this.read().assignments.find((assignment) =>
      assignment.id === assignmentId &&
      assignment.ownerId === ownerId &&
      assignment.projectId === projectId
    );
    return item ? clone(item) : null;
  }

  async list(ownerId: string, projectId: string, modelRevisionId?: string): Promise<BimProductAssignment[]> {
    return this.read().assignments
      .filter((assignment) =>
        assignment.ownerId === ownerId &&
        assignment.projectId === projectId &&
        (!modelRevisionId || assignment.modelRevisionId === modelRevisionId)
      )
      .map(clone);
  }
}
