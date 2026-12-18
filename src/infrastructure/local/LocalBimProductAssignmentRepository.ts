import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type {
  BimProductAssignmentAuditEvent,
  BimProductAssignmentReviewRepository,
} from "@/application/ports/BimProductAssignmentReviewRepository";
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
interface AssignmentState {
  assignments: BimProductAssignment[];
  auditEvents: BimProductAssignmentAuditEvent[];
}
interface LegacyAssignmentState { assignments: BimProductAssignment[] }

const emptyState = (): AssignmentState => ({ assignments: [], auditEvents: [] });
const browserStorage: StorageLike | undefined =
  typeof localStorage === "undefined" ? undefined : localStorage;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isState = (value: unknown): value is AssignmentState =>
  isRecord(value) &&
  Array.isArray(value.assignments) &&
  Array.isArray(value.auditEvents);
const isLegacyState = (value: unknown): value is LegacyAssignmentState =>
  isRecord(value) && Array.isArray(value.assignments) && !("auditEvents" in value);

const assertValidAuditEvent = (event: BimProductAssignmentAuditEvent): void => {
  if (![event.id, event.ownerId, event.projectId, event.assignmentId, event.actorId].every(
    (value) => typeof value === "string" && value.trim().length > 0,
  )) throw new Error("Audit event identity fields are required");
  if (event.decision !== "approved" && event.decision !== "rejected") {
    throw new Error("Audit event decision is invalid");
  }
  if (event.previousStatus !== "proposed" || event.resultingStatus !== event.decision) {
    throw new Error("Audit event transition is invalid");
  }
  if (Number.isNaN(Date.parse(event.occurredAt)) || !/^\\d{4}-\\d{2}-\\d{2}T/.test(event.occurredAt)) {
    throw new Error("Audit event timestamp must be ISO");
  }
  if (event.decision === "rejected" && !event.reason?.trim()) {
    throw new Error("Rejected audit event requires a reason");
  }
};

/**
 * Local prototype for assignment persistence and review.
 * A decision and its audit event are written as one storage document update.
 * Browser localStorage is not a cross-tab/database transaction and is not a
 * production concurrency or authorization boundary.
 */
export class LocalBimProductAssignmentRepository
implements BimProductAssignmentRepository, BimProductAssignmentReviewRepository {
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
      if (isState(parsed)) return parsed;
      if (isLegacyState(parsed)) return { assignments: parsed.assignments, auditEvents: [] };
      return emptyState();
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
    this.write({ ...state, assignments: [stored, ...state.assignments] });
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

  async commitDecision(input: {
    assignment: BimProductAssignment;
    expectedStatus: "proposed";
    auditEvent: BimProductAssignmentAuditEvent;
  }): Promise<BimProductAssignment> {
    assertValidBimProductAssignment(input.assignment);
    assertValidAuditEvent(input.auditEvent);
    const state = this.read();
    const index = state.assignments.findIndex((item) =>
      item.id === input.assignment.id &&
      item.ownerId === input.assignment.ownerId &&
      item.projectId === input.assignment.projectId
    );
    if (index < 0) throw new Error("BIM product assignment was not found");
    const current = state.assignments[index];
    if (current.status !== input.expectedStatus) {
      throw new Error("BIM product assignment changed; expected proposed status (concurrent review)");
    }
    if (input.assignment.status !== input.auditEvent.resultingStatus ||
        input.auditEvent.assignmentId !== current.id ||
        input.auditEvent.ownerId !== current.ownerId ||
        input.auditEvent.projectId !== current.projectId) {
      throw new Error("Review assignment and audit event do not describe the same transition");
    }
    if (state.auditEvents.some((event) => event.id === input.auditEvent.id)) {
      throw new Error("Audit event id already exists");
    }
    const assignments = [...state.assignments];
    assignments[index] = clone(input.assignment);
    const auditEvents = [clone(input.auditEvent), ...state.auditEvents];
    this.write({ assignments, auditEvents });
    return clone(input.assignment);
  }

  async listAuditEvents(
    ownerId: string,
    projectId: string,
    assignmentId: string,
  ): Promise<BimProductAssignmentAuditEvent[]> {
    return this.read().auditEvents
      .filter((event) =>
        event.ownerId === ownerId &&
        event.projectId === projectId &&
        event.assignmentId === assignmentId
      )
      .map(clone);
  }
}
