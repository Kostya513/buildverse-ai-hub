import postgres from "postgres";
import type { BimSqlClient, BimSqlPool, BimSqlQueryResult } from "./PostgresBimRevisionRepository";

export type BuildversePostgresClient = ReturnType<typeof postgres>;

/**
 * Adapts the supported postgres.js driver to the BIM repository SQL port.
 * The application owns the Sql pool lifecycle; each repository operation gets
 * a reserved connection and releases it after COMMIT/ROLLBACK.
 */
export const createPostgresBimSqlPool = (database: BuildversePostgresClient): BimSqlPool => ({
  async connect(): Promise<BimSqlClient> {
    const connection = await database.reserve();
    let released = false;
    return {
      async query<Row = Record<string, unknown>>(
        sql: string,
        values?: readonly unknown[],
      ): Promise<BimSqlQueryResult<Row>> {
        if (released) throw new Error("PostgreSQL BIM connection has already been released");
        const result = await connection.unsafe(sql, values ? [...values] as never[] : []);
        return {
          rows: Array.from(result) as Row[],
          rowCount: result.count,
        };
      },
      release(): void {
        if (released) return;
        released = true;
        connection.release();
      },
    };
  },
});
