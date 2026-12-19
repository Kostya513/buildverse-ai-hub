import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresProjectRepository } from "./PostgresProjectRepository";

const projectRow = {
  id: "project-1", owner_id: "user-1", code: "BV-20261219-ABC123",
  name: "House", description: "", project_type: "private_house",
  lifecycle_stage: "idea", status: "draft", location_json: {},
  area_sqm: null, planned_start_date: null, planned_end_date: null,
  created_at: new Date("2026-12-19T00:00:00.000Z"),
  updated_at: new Date("2026-12-19T00:00:00.000Z"), revision: 2,
};

const createPool = (membershipRows: Array<{ role: string }>) => {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const query = vi.fn(async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
    calls.push({ sql, values });
    if (sql.includes("SELECT role FROM buildverse_project_memberships")) {
      return { rows: membershipRows as Row[], rowCount: membershipRows.length };
    }
    if (sql.includes("UPDATE buildverse_projects")) {
      return { rows: [projectRow as Row], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const client: BimSqlClient = { query: query as unknown as BimSqlClient["query"], release: vi.fn() };
  const pool: BimSqlPool = { connect: async () => client };
  return { pool, calls, query };
};

describe("PostgresProjectRepository update authorization", () => {
  it("locks active edit membership inside the same transaction before updating", async () => {
    const { pool, calls } = createPool([{ role: "editor" }]);
    const repository = new PostgresProjectRepository(pool);
    await repository.update("user-1", "project-1", { name: "Updated" }, 1);

    const begin = calls.findIndex((call) => call.sql === "BEGIN");
    const lock = calls.findIndex((call) => call.sql.includes("SELECT role FROM buildverse_project_memberships"));
    const update = calls.findIndex((call) => call.sql.includes("UPDATE buildverse_projects"));
    const commit = calls.findIndex((call) => call.sql === "COMMIT");
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(lock).toBeGreaterThan(begin);
    expect(calls[lock].sql).toContain("FOR UPDATE");
    expect(update).toBeGreaterThan(lock);
    expect(commit).toBeGreaterThan(update);
  });

  it("rolls back and never updates when edit membership is absent", async () => {
    const { pool, calls } = createPool([]);
    const repository = new PostgresProjectRepository(pool);
    await expect(repository.update("user-1", "project-1", { name: "Unauthorized" })).rejects.toThrow("Forbidden");
    expect(calls.some((call) => call.sql.includes("UPDATE buildverse_projects"))).toBe(false);
    expect(calls.some((call) => call.sql === "ROLLBACK")).toBe(true);
    expect(calls.some((call) => call.sql === "COMMIT")).toBe(false);
  });
});
