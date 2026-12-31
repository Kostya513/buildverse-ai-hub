import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresBuyerLegalProfileRepository } from "./PostgresBuyerLegalProfileRepository";

const makePool=(query:(sql:string,values?:readonly unknown[])=>Promise<{rows:unknown[];rowCount:number|null}>)=>{
  const client={query,release:vi.fn()} as unknown as BimSqlClient;
  return {pool:{connect:async()=>client} as BimSqlPool,client};
};
const profile={
  profileId:"buyer-1",ownerId:"owner-1",projectId:"project-1",revisionNumber:1,
  countryCode:"DE",legalName:"Example GmbH",registrationIdentifierType:"Handelsregister",
  registrationIdentifier:"HRB 123456",taxIdentifierType:"USt-IdNr",taxIdentifier:"DE123456789",
  legalForm:"GmbH",createdBy:"actor-1",createdAt:"2026-12-30T10:00:00.000Z",
};
const profileRow={
  profile_id:profile.profileId,owner_id:profile.ownerId,project_id:profile.projectId,
  revision_number:1,country_code:"DE",legal_name:"Example GmbH",
  registration_identifier_type:"Handelsregister",registration_identifier:"HRB 123456",
  tax_identifier_type:"USt-IdNr",tax_identifier:"DE123456789",legal_form:"GmbH",
  created_by:"actor-1",created_at:profile.createdAt,
};
const verification={
  verificationId:"verification-1",profileId:"buyer-1",sourceSystem:"trusted-register",
  sourceRecordReference:"record-123",verificationMethod:"registry-query",
  result:"verified" as const,evidenceReference:"evidence://record-123",
  evidenceSha256:"b".repeat(64),verifiedBySystem:"registry-adapter",
  checkedAt:"2026-12-30T10:00:00.000Z",validUntil:"2027-01-30T10:00:00.000Z",
};

describe("PostgresBuyerLegalProfileRepository",()=>{
  it("creates an immutable project-scoped profile with membership check and audit",async()=>{
    const statements:string[]=[];
    const parameters:unknown[][]=[];
    const query=vi.fn(async(sql:string,values?:readonly unknown[])=>{
      statements.push(sql);
      parameters.push([...(values??[])]);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"owner"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_profile_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("COALESCE(MAX(revision_number)+1,1)"))return {rows:[{next_revision:1}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_buyer_legal_profiles"))return {rows:[profileRow],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool,client}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).createProfile({
      profile,idempotencyKey:"create-1",payloadSha256:"a".repeat(64),
    });
    expect(result).toMatchObject({profile:{profileId:"buyer-1",ownerId:"owner-1",countryCode:"DE"},replayed:false});
    const lockIndex=statements.findIndex(sql=>sql.includes("pg_advisory_xact_lock"));
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(parameters[lockIndex]).toEqual(["buyer-legal-profile-project:owner-1:project-1"]);
    expect(statements.some(sql=>sql.includes("COALESCE(MAX(revision_number)+1,1)"))).toBe(true);
    expect(statements.some(sql=>sql.includes("m.role IN ('owner','admin','editor','viewer')"))).toBe(true);
    expect(statements.some(sql=>sql.includes("buyer_legal_profile.created"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("fails closed when the actor is not an active project owner or admin",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{statements.push(sql);return {rows:[],rowCount:0};});
    const {pool}=makePool(query);
    await expect(new PostgresBuyerLegalProfileRepository(pool).createProfile({
      profile,idempotencyKey:"create-1",payloadSha256:"a".repeat(64),
    })).rejects.toThrow("active project owner or admin");
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_profiles"))).toBe(false);
    expect(statements.at(-1)).toBe("ROLLBACK");
  });

  it("records source-attributed verification evidence without mutating the legal profile",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"admin"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_profile_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("FROM buildverse_buyer_legal_profiles"))return {rows:[{profile_id:"buyer-1"}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).recordVerification({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",verification,
      actorId:"actor-1",idempotencyKey:"verify-1",payloadSha256:"c".repeat(64),
    });
    expect(result).toEqual({verificationId:"verification-1",result:"verified",replayed:false});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_profile_verifications"))).toBe(true);
    expect(statements.some(sql=>sql.includes("buyer_legal_profile.verification_recorded"))).toBe(true);
    expect(statements.some(sql=>sql.includes("UPDATE buildverse_buyer_legal_profiles"))).toBe(false);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("rejects malformed or mismatched verification evidence before persistence",async()=>{
    const query=vi.fn(async()=>({rows:[],rowCount:0}));
    const {pool}=makePool(query);
    await expect(new PostgresBuyerLegalProfileRepository(pool).recordVerification({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",
      verification:{...verification,profileId:"another-profile"},
      actorId:"actor-1",idempotencyKey:"verify-1",payloadSha256:"c".repeat(64),
    })).rejects.toThrow("evidence is invalid");
    await expect(new PostgresBuyerLegalProfileRepository(pool).recordVerification({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",
      verification:{...verification,validUntil:"2026-12-30T09:00:00.000Z"},
      actorId:"actor-1",idempotencyKey:"verify-1",payloadSha256:"c".repeat(64),
    })).rejects.toThrow("validity interval");
    expect(query).not.toHaveBeenCalled();
  });

  it("selects only current, unrevoked verified evidence",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"owner"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_profile_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("FROM buildverse_buyer_legal_profile_verifications"))return {rows:[{verification_id:"verification-1"}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).selectVerifiedProfile({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",verificationId:"verification-1",
      actorId:"actor-1",selectedAt:"2026-12-30T11:00:00.000Z",
      idempotencyKey:"select-1",payloadSha256:"d".repeat(64),
    });
    expect(result).toEqual({profileId:"buyer-1",verificationId:"verification-1",replayed:false});
    const verificationSql=statements.find(sql=>sql.includes("FROM buildverse_buyer_legal_profile_verifications"));
    expect(verificationSql).toContain("v.valid_until > $5");
    expect(verificationSql).toContain("r.verification_id IS NULL");
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_project_buyer_legal_profile_selections"))).toBe(true);
    expect(statements.some(sql=>sql.includes("buyer_legal_profile.selected"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("fails closed when verification is expired or revoked",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"owner"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_profile_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("FROM buildverse_buyer_legal_profile_verifications"))return {rows:[],rowCount:0};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    await expect(new PostgresBuyerLegalProfileRepository(pool).selectVerifiedProfile({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",verificationId:"verification-1",
      actorId:"actor-1",selectedAt:"2026-12-30T11:00:00.000Z",
      idempotencyKey:"select-1",payloadSha256:"d".repeat(64),
    })).rejects.toThrow("Current unrevoked verified");
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_project_buyer_legal_profile_selections"))).toBe(false);
    expect(statements.at(-1)).toBe("ROLLBACK");
  });

  it("records revocation and relies on the database trigger to clear the active selection",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"admin"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_profile_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("FROM buildverse_buyer_legal_profile_verifications"))return {rows:[{verification_id:"verification-1"}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).revokeVerification({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",verificationId:"verification-1",
      actorId:"actor-1",reason:"Source evidence withdrawn",revokedAt:"2026-12-30T12:00:00.000Z",
      idempotencyKey:"revoke-1",payloadSha256:"e".repeat(64),
    });
    expect(result).toEqual({verificationId:"verification-1",revoked:true,replayed:false});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_profile_verification_revocations"))).toBe(true);
    expect(statements.some(sql=>sql.includes("buyer_legal_profile.verification_revoked"))).toBe(true);
    expect(statements.some(sql=>sql.includes("DELETE FROM buildverse_project_buyer_legal_profile_selections"))).toBe(false);
    expect(statements.at(-1)).toBe("COMMIT");
  });
  it("writes the first two-person review and its immutable audit event atomically",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"owner"}],rowCount:1};
      if(sql.includes("SELECT attempt_id,state"))return {rows:[{attempt_id:7,state:"delivery_unknown"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_verification_reviews r"))return {rows:[],rowCount:0};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).submitVerificationAttemptReview({
      ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",attemptId:7,
      actorId:"reviewer-1",evidenceReference:"evidence://case/7",evidenceSha256:"a".repeat(64),idempotencyKey:"review-first",
      payloadSha256:"f".repeat(64),occurredAt:"2026-12-30T12:00:00.000Z",
    });
    expect(result).toMatchObject({status:"pending_second_approval",firstReviewerId:"reviewer-1",secondReviewerId:null,replayed:false});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_verification_reviews"))).toBe(true);
    expect(statements.some(sql=>sql.includes("first_reviewer_submitted"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("records the independent confirmation and replays the same second-reviewer idempotency key",async()=>{
    const statements:string[]=[];
    const existing={review_id:"review-7",first_reviewer_id:"reviewer-1",evidence_reference:"evidence://case/7",evidence_sha256:"a".repeat(64),
      idempotency_key:"review-first",payload_sha256:"f".repeat(64),second_reviewer_id:null,
      second_idempotency_key:null,second_payload_sha256:null,second_evidence_sha256:null};
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"admin"}],rowCount:1};
      if(sql.includes("SELECT attempt_id,state"))return {rows:[{attempt_id:7,state:"delivery_unknown"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_verification_reviews r"))return {rows:[existing],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const input={ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",attemptId:7,
      actorId:"reviewer-2",evidenceReference:"evidence://case/7",evidenceSha256:"a".repeat(64),idempotencyKey:"review-second",
      payloadSha256:"f".repeat(64),occurredAt:"2026-12-30T12:05:00.000Z"};
    const result=await new PostgresBuyerLegalProfileRepository(pool).submitVerificationAttemptReview(input);
    expect(result).toMatchObject({status:"awaiting_provider_reconciliation",secondReviewerId:"reviewer-2",replayed:false});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_verification_review_confirmations"))).toBe(true);
    expect(statements.some(sql=>sql.includes("second_reviewer_confirmed"))).toBe(true);
    existing.second_reviewer_id="reviewer-2";
    existing.second_idempotency_key="review-second";
    existing.second_payload_sha256="f".repeat(64);existing.second_evidence_sha256="a".repeat(64);
    const replay=await new PostgresBuyerLegalProfileRepository(pool).submitVerificationAttemptReview(input);
    expect(replay).toMatchObject({status:"awaiting_provider_reconciliation",secondReviewerId:"reviewer-2",replayed:true});
    expect(statements.filter(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_verification_review_confirmations"))).toHaveLength(1);
  });

  it("rejects a second-reviewer replay with a changed idempotency key or evidence",async()=>{
    const existing={review_id:"review-7",first_reviewer_id:"reviewer-1",evidence_reference:"evidence://case/7",evidence_sha256:"a".repeat(64),
      idempotency_key:"review-first",payload_sha256:"f".repeat(64),second_reviewer_id:"reviewer-2",
      second_idempotency_key:"review-second",second_payload_sha256:"f".repeat(64)};
    const query=vi.fn(async(sql:string)=>{
      if(sql.includes("FROM buildverse_projects"))return {rows:[{owner_id:"owner-1",role:"admin"}],rowCount:1};
      if(sql.includes("SELECT attempt_id,state"))return {rows:[{attempt_id:7,state:"delivery_unknown"}],rowCount:1};
      if(sql.includes("FROM buildverse_buyer_legal_verification_reviews r"))return {rows:[existing],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const base={ownerId:"owner-1",projectId:"project-1",profileId:"buyer-1",attemptId:7,
      actorId:"reviewer-2",evidenceReference:"evidence://case/7",evidenceSha256:"a".repeat(64),idempotencyKey:"review-second",
      payloadSha256:"f".repeat(64),occurredAt:"2026-12-30T12:05:00.000Z"};
    await expect(new PostgresBuyerLegalProfileRepository(pool).submitVerificationAttemptReview({
      ...base,idempotencyKey:"different-key",
    })).rejects.toThrow("already has an independent confirmation");
    await expect(new PostgresBuyerLegalProfileRepository(pool).submitVerificationAttemptReview({
      ...base,evidenceReference:"evidence://different",evidenceSha256:"b".repeat(64),
    })).rejects.toThrow("already has an independent confirmation");
  });


  it("reconciles a completed provider event atomically after two-person evidence review",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("SELECT * FROM buildverse_buyer_verification_provider_events")) return {rows:[{
        event_record_id:"provider-event-1",provider_id:"registry-eu",provider_identity:"trusted-registry-eu",
        state:"received",event_type:"verification.completed",provider_occurred_at:"2026-12-30T10:00:00.000Z",
        valid_until:"2027-01-30T10:00:00.000Z",attempt_id:7,owner_id:"owner-1",project_id:"project-1",
        profile_id:"buyer-1",provider_event_id:"event-1",verification_method:"registry_lookup",
        evidence_reference:"evidence://case/7",evidence_sha256:"a".repeat(64),
      }],rowCount:1};
      if(sql.includes("SELECT attempt_id,state")) return {rows:[{attempt_id:7,state:"delivery_unknown"}],rowCount:1};
      if(sql.includes("SELECT r.evidence_reference")) return {rows:[{evidence_reference:"evidence://case/7",first_reviewer_id:"reviewer-a",reviewer_id:"reviewer-b",evidence_sha256:"a".repeat(64),confirmed_evidence_sha256:"a".repeat(64)}],rowCount:1};
      if(sql.includes("SELECT profile_id FROM buildverse_buyer_legal_profiles")) return {rows:[{profile_id:"buyer-1"}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).reconcile({
      eventRecordId:"provider-event-1",providerId:"registry-eu",providerIdentity:"trusted-registry-eu",
      verificationId:"verification-provider-1",processedAt:"2026-12-30T11:00:00.000Z",
    });
    expect(result).toEqual({status:"processed",verificationId:"verification-provider-1",replayed:false});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_profile_verifications"))).toBe(true);
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_verification_provider_audit_events"))).toBe(true);
    expect(statements.some(sql=>sql.includes("state='completed'"))).toBe(true);
    expect(statements.some(sql=>sql.includes("state='processed'"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("quarantines a provider event when either reviewer approved a different evidence digest",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("SELECT * FROM buildverse_buyer_verification_provider_events")) return {rows:[{
        event_record_id:"provider-event-hash-mismatch",provider_id:"registry-eu",provider_identity:"trusted-registry-eu",
        state:"received",event_type:"verification.completed",provider_occurred_at:"2026-12-30T10:00:00.000Z",
        valid_until:"2027-01-30T10:00:00.000Z",attempt_id:9,owner_id:"owner-1",project_id:"project-1",
        profile_id:"buyer-1",provider_event_id:"event-9",verification_method:"registry_lookup",
        evidence_reference:"evidence://case/9",evidence_sha256:"a".repeat(64),
      }],rowCount:1};
      if(sql.includes("SELECT attempt_id,state")) return {rows:[{attempt_id:9,state:"delivery_unknown"}],rowCount:1};
      if(sql.includes("SELECT r.evidence_reference")) return {rows:[{evidence_reference:"evidence://case/9",evidence_sha256:"b".repeat(64),first_reviewer_id:"reviewer-a",reviewer_id:"reviewer-b",confirmed_evidence_sha256:"b".repeat(64)}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).reconcile({
      eventRecordId:"provider-event-hash-mismatch",providerId:"registry-eu",providerIdentity:"trusted-registry-eu",
      verificationId:"verification-hash-mismatch",processedAt:"2026-12-30T11:00:00.000Z",
    });
    expect(result).toEqual({status:"quarantined",reason:"reviewed_evidence_mismatch"});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_profile_verifications"))).toBe(false);
  });

  it("leaves a valid provider event pending until the independent second review exists",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("SELECT * FROM buildverse_buyer_verification_provider_events")) return {rows:[{
        event_record_id:"provider-event-2",provider_id:"registry-eu",provider_identity:"trusted-registry-eu",
        state:"received",event_type:"verification.completed",provider_occurred_at:"2026-12-30T10:00:00.000Z",
        valid_until:"2027-01-30T10:00:00.000Z",attempt_id:8,owner_id:"owner-1",project_id:"project-1",
        profile_id:"buyer-1",provider_event_id:"event-2",verification_method:"registry_lookup",
        evidence_reference:"evidence://case/8",evidence_sha256:"b".repeat(64),
      }],rowCount:1};
      if(sql.includes("SELECT attempt_id,state")) return {rows:[{attempt_id:8,state:"delivery_unknown"}],rowCount:1};
      if(sql.includes("SELECT r.evidence_reference")) return {rows:[],rowCount:0};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresBuyerLegalProfileRepository(pool).reconcile({
      eventRecordId:"provider-event-2",providerId:"registry-eu",providerIdentity:"trusted-registry-eu",
      verificationId:"verification-provider-2",processedAt:"2026-12-30T11:00:00.000Z",
    });
    expect(result).toEqual({status:"pending_review"});
    expect(statements.some(sql=>sql.includes("INSERT INTO buildverse_buyer_legal_profile_verifications"))).toBe(false);
    expect(statements.some(sql=>sql.includes("state='processed'"))).toBe(false);
    expect(statements.at(-1)).toBe("COMMIT");
  });

});