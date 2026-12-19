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
    const db = setup([{ match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "owner" }] }, { match: "SELECT user_id FROM buildverse_account_credentials", rows: [{ user_id: "user-2" }] }, { match: "SELECT membership_id, role", rows: [] }]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "owner-1", projectId: "project-1", targetUserId: "user-2", role: "editor" })).resolves.toBeUndefined();
    expect(db.query.mock.calls[0][0]).toBe("BEGIN");
    expect(db.query.mock.calls.some(([sql]) => sql.includes("pg_advisory_xact_lock"))).toBe(true);
    const actorAccessQuery = db.query.mock.calls.find(([sql]) => sql.includes("JOIN buildverse_account_credentials AS account"));
    expect(actorAccessQuery?.[0]).toContain("FOR SHARE OF account");
    const targetAccountQuery = db.query.mock.calls.find(([sql]) => sql.includes("SELECT user_id FROM buildverse_account_credentials"));
    expect(targetAccountQuery?.[0]).toContain("FOR SHARE");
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
    const actorAccessQuery = db.query.mock.calls.find(([sql]) => sql.includes("JOIN buildverse_account_credentials AS account"));
    expect(actorAccessQuery?.[0]).toContain("FOR SHARE OF account");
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
  it("prevents an admin from demoting an existing project owner", async () => {
    const db = setup([
      { match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "admin" }] },
      { match: "SELECT user_id FROM buildverse_account_credentials", rows: [{ user_id: "owner-2" }] },
      { match: "SELECT membership_id, role", rows: [{ membership_id: 12, role: "owner" }] },
    ]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "admin-1", projectId: "project-1", targetUserId: "owner-2", role: "viewer" })).rejects.toThrow(/cannot change owner or admin/);
    expect(db.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO buildverse_project_memberships"))).toBe(false);
  });

  it("rejects grants to disabled or missing accounts", async () => {
    const db = setup([
      { match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "owner" }] },
      { match: "SELECT user_id FROM buildverse_account_credentials", rows: [] },
    ]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "owner-1", projectId: "project-1", targetUserId: "disabled-user", role: "viewer" })).rejects.toThrow(/Target account is not active/);
    expect(db.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO buildverse_project_memberships"))).toBe(false);
  });

  it("requires active project membership before granting model membership", async () => {
    const db = setup([
      { match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "owner" }] },
      { match: "SELECT user_id FROM buildverse_account_credentials", rows: [{ user_id: "user-2" }] },
      { match: "SELECT membership_id FROM buildverse_project_memberships", rows: [] },
    ]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.grant({ actorUserId: "owner-1", projectId: "project-1", targetUserId: "user-2", role: "editor", modelId: "model-1" })).rejects.toThrow(/requires active project membership/);
  });

  it("revokes all model-scoped memberships when project membership is revoked and audits each scope", async () => {
    const db = setup([
      { match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "owner" }] },
      { match: "AND model_id IS NOT DISTINCT FROM $3", rows: [{ membership_id: 21, role: "editor" }] },
      { match: "model_id IS NOT NULL AND revoked_at IS NULL", rows: [
        { membership_id: 22, role: "viewer" }, { membership_id: 23, role: "editor" },
      ] },
    ]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.revoke({
      actorUserId: "owner-1", projectId: "project-1", targetUserId: "user-2",
    })).resolves.toBeUndefined();
    const updates = db.query.mock.calls.filter(([sql]) =>
      sql.startsWith("UPDATE buildverse_project_memberships"));
    expect(updates).toHaveLength(3);
    const auditInserts = db.query.mock.calls.filter(([sql]) =>
      sql.includes("INSERT INTO buildverse_membership_audit"));
    expect(auditInserts).toHaveLength(3);
    expect(db.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  });

  it("prevents an admin from revoking another admin membership", async () => {
    const db = setup([
      { match: "SELECT role FROM buildverse_project_memberships", rows: [{ role: "admin" }] },
      { match: "SELECT membership_id, role", rows: [{ membership_id: 31, role: "admin" }] },
    ]);
    const service = new PostgresProjectMembershipService(db.pool);
    await expect(service.revoke({
      actorUserId: "admin-1", projectId: "project-1", targetUserId: "admin-2",
    })).rejects.toThrow(/admins cannot revoke owner or admin/);
    expect(db.query.mock.calls.some(([sql]) =>
      sql.startsWith("UPDATE buildverse_project_memberships"))).toBe(false);
  });

  it("rolls back membership changes when the audit insert fails", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("INSERT INTO buildverse_membership_audit")) {
        throw new Error("audit storage unavailable");
      }
      if (sql.includes("SELECT role FROM buildverse_project_memberships")) {
        return { rows: [{ role: "owner" }] as never[], rowCount: 1 };
      }
      if (sql.includes("buildverse_account_credentials")) {
        return { rows: [{ user_id: "user-2" }] as never[], rowCount: 1 };
      }
      return { rows: [] as never[], rowCount: 1 };
    });
    const release = vi.fn();
    const client: BimSqlClient = {
      query: query as unknown as BimSqlClient["query"], release,
    };
    const pool: BimSqlPool = { connect: async () => client };
    const service = new PostgresProjectMembershipService(pool);
    await expect(service.grant({
      actorUserId: "owner-1", projectId: "project-1", targetUserId: "user-2", role: "viewer",
    })).rejects.toThrow("audit storage unavailable");
    expect(query.mock.calls.some(([sql]) => sql === "ROLLBACK")).toBe(true);
    expect(query.mock.calls.some(([sql]) => sql === "COMMIT")).toBe(false);
    expect(release).toHaveBeenCalledOnce();
  });

});