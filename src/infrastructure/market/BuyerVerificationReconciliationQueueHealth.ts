import type { BimSqlPool, BimSqlQueryResult } from "@/infrastructure/bim/PostgresBimRevisionRepository";

export interface BuyerVerificationReconciliationQueueHealth {
  pending: number;
  leased: number;
  expiredLeases: number;
  quarantined: number;
  completed: number;
  retrying: number;
  oldestPendingAt: string | null;
  observedAt: string;
}

type QueueHealthRow = {
  pending: number | string;
  leased: number | string;
  expired_leases: number | string;
  quarantined: number | string;
  completed: number | string;
  retrying: number | string;
  oldest_pending_at: Date | string | null;
};

const count = (value: number | string, field: string): number => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("Buyer verification queue health returned an invalid " + field);
  }
  return parsed;
};

/** Read-only operational snapshot. It never mutates queue leases or job state. */
export const readBuyerVerificationReconciliationQueueHealth = async (
  pool: BimSqlPool,
  now: Date = new Date(),
): Promise<BuyerVerificationReconciliationQueueHealth> => {
  if (!Number.isFinite(now.getTime())) throw new Error("Buyer verification queue health clock is invalid");
  const client = await pool.connect();
  let result: BimSqlQueryResult<QueueHealthRow>;
  try {
    result = await client.query<QueueHealthRow>(
    `SELECT
       COUNT(*) FILTER (WHERE state='pending') AS pending,
       COUNT(*) FILTER (WHERE state='leased') AS leased,
       COUNT(*) FILTER (WHERE state='leased' AND lease_expires_at <= $1) AS expired_leases,
       COUNT(*) FILTER (WHERE state='quarantined') AS quarantined,
       COUNT(*) FILTER (WHERE state='completed') AS completed,
       COUNT(*) FILTER (WHERE state='pending' AND attempt_count > 0) AS retrying,
       MIN(available_at) FILTER (WHERE state='pending') AS oldest_pending_at
     FROM buildverse_buyer_verification_reconciliation_jobs`,
    [now.toISOString()],
    );
  } finally {
    client.release();
  }
  const row = result.rows[0];
  if (!row) throw new Error("Buyer verification queue health query returned no aggregate row");
  let oldest: string | null = null;
  if (row.oldest_pending_at != null) {
    const oldestDate = row.oldest_pending_at instanceof Date
      ? row.oldest_pending_at : new Date(String(row.oldest_pending_at));
    if (!Number.isFinite(oldestDate.getTime())) {
      throw new Error("Buyer verification queue health returned an invalid oldest pending timestamp");
    }
    oldest = oldestDate.toISOString();
  }
  return {
    pending: count(row.pending, "pending count"),
    leased: count(row.leased, "leased count"),
    expiredLeases: count(row.expired_leases, "expired lease count"),
    quarantined: count(row.quarantined, "quarantined count"),
    completed: count(row.completed, "completed count"),
    retrying: count(row.retrying, "retry count"),
    oldestPendingAt: oldest,
    observedAt: now.toISOString(),
  };
};
