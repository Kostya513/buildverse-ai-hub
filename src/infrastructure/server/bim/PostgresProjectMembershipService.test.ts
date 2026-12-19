// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresProjectMembershipService } from "./PostgresProjectMembershipService";

const setup = (responses: Array<{ match: string; rows?: unknown[]; rowCount?: number }> = []) => {
  const query = vi.fn(async (sql: string, _values?: readonly unknown[]) => {
    const response = responses.find((entry) => sql.includes(entry.match));
    return { rows: (response?.rows ?? []) as never[], rowCount: response?.rowCount ?? response?.rows?.length ?? 1 };
  });
  const release = vi.fn();
  const client: BimSqlClient = { query: query as unknown as BimSqlClient["query"], release };
  const pool: BimSqlPool = { connect: async () => client };
  return { pool, query, release };
};

describe("PostgresProjectMembershipService", () => {
  it("grants a role transactionally and records an audit event", async () => {
    const db = setup([{ match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "owner" }] }, { match: "SELECT membership_id, role", rows: [] }]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "owner-1", projectId: "project-1", targetUserId: "user-2", role: "editor" })).resolves.toBeUndefined();
    expect(db.query.mock.calls[0][0]).toBe("BEGIN");
    expect(db.query.mock.calls.some(([sql]) => sql.includes("pg_advisory_xact_lock"))).toBe(true);
    expect(db.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO buildverse_project_memberships"))).toBe(true);
    expect(db.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO buildverse_membership_audit"))).toBe(true);
    expect(db.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(db.release).toHaveBeenCalledOnce();
  });

  it("prevents an admin from granting administrator or owner roles", async () => {
    const db = setup([{ match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "admin" }] }]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "admin-1", projectId: "project-1", targetUserId: "user-2", role: "admin" })).rejects.toThrow(/admins may grant/);
    expect(db.query.mock.calls.some(([sql]) => sql === "ROLLBACK")).toBe(true);
    expect(db.release).toHaveBeenCalledOnce();
  });

  it("prevents removal or demotion of the last project owner", async () => {
    const db = setup([{ match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "owner" }] }, { match: "SELECT membership_id, role", rows: [{ membership_id: 7, role: "owner" }] }, { match: "COUNT(*)", rows: [{ owner_count: "1" }] }]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.revoke({ actorUserId: "owner-1", projectId: "project-1", targetUserId: "owner-1" })).rejects.toThrow(/at least one active owner/);
    expect(db.query.mock.calls.some(([sql]) => sql.startsWith("UPDATE buildverse_project_memberships"))).toBe(false);
  });

  it("allows an admin to revoke a viewer and commits the audit record", async () => {
    const db = setup([{ match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "admin" }] }, { match: "SELECT membership_id, role", rows: [{ membership_id: 9, role: "viewer" }] }]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.revoke({ actorUserId: "admin-1", projectId: "project-1", targetUserId: "viewer-1" })).resolves.toBeUndefined();
    expect(db.query.mock.calls.some(([sql]) => sql.includes("UPDATE buildverse_project_memberships"))).toBe(true);
    expect(db.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO buildverse_membership_audit"))).toBe(true);
    expect(db.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  });

  it("does not allow model-scoped ownership", async () => {
    const db = setup();
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "owner-1", projectId: "project-1", targetUserId: "user-2", role: "owner", modelId: "model-1" })).rejects.toThrow(/cannot be model-scoped/);
    expect(db.query).not.toHaveBeenCalled();
  });
});
