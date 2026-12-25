import { describe, expect, it, vi } from "vitest";
import { PostgresProcurementDispatchResolutionRepository } from "./PostgresProcurementDispatchResolutionRepository";

const input = {
  dispatchId:"dispatch-1",ownerId:"owner-1",projectId:"project-1",actorId:"admin-1",
  occurredAt:"2026-12-25T10:00:00.000Z",
  resolution:{decision:"confirm_not_delivered" as const,evidenceReference:"case:SUP-441"},
};
const clientHarness = (responses: Array<{rows?: Record<string,unknown>[];rowCount?:number}> = []) => {
  const query = vi.fn(async (sql?: string) => {
    if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return {rows:[],rowCount:1};
    const response = responses.shift() ?? {rows:[],rowCount:1};
    return { ...response, rowCount: response.rowCount ?? 1 };
  });
  const client = {query,release:vi.fn()};
  const pool = {connect:vi.fn(async () => client)};
  return {pool,client,query};
};

describe("PostgresProcurementDispatchResolutionRepository", () => {
  it("records first approval but keeps dispatch quarantined", async () => {
    const h=clientHarness([
      {rows:[{role:"admin"}]},{rows:[{dispatch_id:"dispatch-1",state:"delivery_unknown",channel:"edi"}]},
      {rows:[]},{rows:[]},
    ]);
    const result=await new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval(input);
    expect(result).toMatchObject({status:"pending_second_approval",resultingState:"delivery_unknown",requestedBy:"admin-1"});
    expect(h.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO buildverse_procurement_dispatch_resolution_reviews"),expect.any(Array));
    expect(h.query).toHaveBeenCalledWith("COMMIT");
    expect(h.client.release).toHaveBeenCalled();
  });

  it("requires a different authorized administrator and exact matching evidence for the second approval", async () => {
    const h=clientHarness([
      {rows:[{role:"admin"}]},{rows:[{dispatch_id:"dispatch-1",state:"delivery_unknown",channel:"edi"}]},
      {rows:[{requested_by:"admin-1",confirmed_by:null,decision:"confirm_not_delivered",evidence_reference:"case:SUP-441",provider_message_id:null,provider_accepted_at:null}]},
    ]);
    await expect(new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval(input))
      .rejects.toThrow("different project administrator");
    expect(h.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("keeps delivery quarantined after two matching operator attestations", async () => {
    const h=clientHarness([
      {rows:[{role:"admin"}]},{rows:[{dispatch_id:"dispatch-1",state:"delivery_unknown",channel:"edi"}]},
      {rows:[{requested_by:"admin-1",confirmed_by:null,decision:"confirm_not_delivered",evidence_reference:"case:SUP-441",provider_message_id:null,provider_accepted_at:null}]},
      {rows:[]},{rows:[]},{rows:[]},
    ]);
    const result=await new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval({
      ...input,actorId:"admin-2",
    });
    expect(result).toMatchObject({status:"awaiting_provider_verification",resultingState:"delivery_unknown",requestedBy:"admin-1",confirmedBy:"admin-2"});
    expect(h.query.mock.calls.some(([sql]) => typeof sql === "string" && /UPDATE buildverse_procurement_dispatch_outbox/i.test(sql))).toBe(false);
    expect(h.query).toHaveBeenCalledWith("COMMIT");
  });

  it("rolls back when the second-approval compare-and-set updates no row", async () => {
    const h=clientHarness([
      {rows:[{role:"admin"}]},
      {rows:[{dispatch_id:"dispatch-1",state:"delivery_unknown",channel:"edi"}]},
      {rows:[{requested_by:"admin-1",confirmed_by:null,decision:"confirm_not_delivered",evidence_reference:"case:SUP-441",provider_message_id:null,provider_accepted_at:null}]},
      {rows:[],rowCount:0},
    ]);
    await expect(new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval({
      ...input,actorId:"admin-2",
    })).rejects.toThrow("confirmation changed concurrently");
    expect(h.query).toHaveBeenCalledWith("ROLLBACK");
    expect(h.query).not.toHaveBeenCalledWith("COMMIT");
  });

  it("rejects replay after the second administrator has already confirmed", async () => {
    const h=clientHarness([
      {rows:[{role:"admin"}]},
      {rows:[{dispatch_id:"dispatch-1",state:"delivery_unknown",channel:"edi"}]},
      {rows:[{requested_by:"admin-1",confirmed_by:"admin-2",decision:"confirm_not_delivered",evidence_reference:"case:SUP-441",provider_message_id:null,provider_accepted_at:null}]},
    ]);
    await expect(new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval({
      ...input,actorId:"admin-3",
    })).rejects.toThrow("already been completed");
    expect(h.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("does not allow editors to resolve uncertain supplier delivery", async () => {
    const h=clientHarness([{rows:[]}]);
    await expect(new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval(input))
      .rejects.toThrow("Forbidden");
    expect(h.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("requires a matching provider channel before accepting a delivered attestation", async () => {
    const h=clientHarness([{rows:[{role:"owner"}]},{rows:[{dispatch_id:"dispatch-1",state:"delivery_unknown",channel:"edi"}]}]);
    await expect(new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval({
      ...input, resolution:{decision:"confirm_delivered",evidenceReference:"case:SUP-441",
        receipt:{providerMessageId:"message-1",acceptedAt:"2026-12-25T09:59:00.000Z",channel:"email_gateway"}},
    })).rejects.toThrow("channel does not match");
    expect(h.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("requires a valid provider receipt for a delivered attestation", async () => {
    const h=clientHarness([]);
    await expect(new PostgresProcurementDispatchResolutionRepository(h.pool as never).submitApproval({
      ...input,resolution:{decision:"confirm_delivered",evidenceReference:"case:SUP-441",
        receipt:{providerMessageId:" ",acceptedAt:"invalid",channel:"edi"}},
    })).rejects.toThrow("valid provider receipt");
    expect(h.pool.connect).not.toHaveBeenCalled();
  });
});
