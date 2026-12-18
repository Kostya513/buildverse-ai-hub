import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";

/** Persistence boundary for immutable BIM-to-catalogue assignment records. */
export interface BimProductAssignmentRepository {
  create(assignment: BimProductAssignment): Promise<BimProductAssignment>;
  getById(ownerId: string, projectId: string, assignmentId: string): Promise<BimProductAssignment | null>;
  list(ownerId: string, projectId: string, modelRevisionId?: string): Promise<BimProductAssignment[]>;
}
