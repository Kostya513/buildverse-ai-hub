import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

export type BuildverseProjectRole = "owner" | "admin" | "editor" | "viewer";
export interface MembershipChange {
  actorUserId: string;
  projectId: string;
  targetUserId: string;
  role: BuildverseProjectRole;
  modelId?: string | null;
}
export interface MembershipRevocation {
  actorUserId: string;
  projectId: string;
  targetUserId: string;
  modelId?: string | null;
}
interface RoleRow { role: BuildverseProjectRole }
interface MembershipRow { membership_id: string | number; role: BuildverseProjectRole }

/**
 * Transactional project/model membership administration.
 * Project owners control all roles; project admins may control only editor/viewer
 * grants. Model-scoped grants cannot create or transfer project ownership.
 */
export class PostgresProjectMembershipService {
  constructor(private readonly pool: BimSqlPool) {}

  async grant(input: MembershipChange): Promise<void> {
    const actor = input.actorUserId.trim();
    const target = input.targetUserId.trim();
    const project = input.projectId.trim();
    const model = input.modelId?.trim() || null;
    if (!actor || !target || !project || actor.length > 256 || target.length > 256 || project.length > 256 ||
        (model !== null && model.length > 256)) throw new Error("Invalid membership scope or identity");
    if (!["owner", "admin", "editor", "viewer"].includes(input.role)) throw new Error("Invalid project role");
    if (input.role === "owner" && model) throw new Error("Project ownership cannot be model-scoped");

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [project]);
      const actorResult = await client.query<RoleRow>(
        `SELECT role FROM buildverse_project_memberships
          JOIN buildverse_account_credentials AS account
            ON account.user_id = buildverse_project_memberships.user_id AND account.status = 'active'
          WHERE buildverse_project_memberships.project_id = $1
            AND buildverse_project_memberships.user_id = $2
            AND buildverse_project_memberships.revoked_at IS NULL
            AND buildverse_project_memberships.model_id IS NULL
          ORDER BY CASE buildverse_project_memberships.role WHEN 'owner' THEN 2 WHEN 'admin' THEN 1 ELSE 0 END DESC
          LIMIT 1
          FOR SHARE OF account`, [project, actor]);
      const actorRole = actorResult.rows[0]?.role;
      if (actorRole !== "owner" && actorRole !== "admin") throw new Error("Forbidden: project owner or admin role required");
      if (actorRole === "admin" && (input.role === "owner" || input.role === "admin")) {
        throw new Error("Forbidden: admins may grant only editor or viewer roles");
      }

      const accountResult = await client.query<{ user_id: string }>(
        `SELECT user_id FROM buildverse_account_credentials
          WHERE user_id = $1 AND status = 'active' LIMIT 1
          FOR SHARE`, [target]);
      if (!accountResult.rows[0]) throw new Error("Target account is not active");

      if (model) {
        const projectMembership = await client.query<{ membership_id: string | number }>(
          `SELECT membership_id FROM buildverse_project_memberships
            WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL
            LIMIT 1`, [project, target]);
        if (!projectMembership.rows[0]) throw new Error("Model membership requires active project membership");
      }

      const scopeResult = await client.query<MembershipRow>(
        `SELECT membership_id, role FROM buildverse_project_memberships
          WHERE project_id = $1 AND user_id = $2 AND revoked_at IS NULL
            AND model_id IS NOT DISTINCT FROM $3
          LIMIT 1`, [project, target, model]);
      const previous = scopeResult.rows[0];
      if (actorRole === "admin" && previous && (previous.role === "owner" || previous.role === "admin")) {
        throw new Error("Forbidden: admins cannot change owner or admin memberships");
      }
      if (previous?.role === "owner" && input.role !== "owner") {
        const owners = await client.query<{ owner_count: number | string }>(
          `SELECT COUNT(*) AS owner_count FROM buildverse_project_memberships
            WHERE project_id = $1 AND model_id IS NULL AND role = 'owner' AND revoked_at IS NULL`,
          [project]);
        if (Number(owners.rows[0]?.owner_count ?? 0) <= 1) throw new Error("The project must retain at least one active owner");
      }
      if (previous) {
        await client.query(
          "UPDATE buildverse_project_memberships SET revoked_at = now() WHERE membership_id = $1 AND revoked_at IS NULL",
          [previous.membership_id]);
      }
      await client.query(
        `INSERT INTO buildverse_project_memberships (project_id, user_id, model_id, role, granted_by)
         VALUES ($1, $2, $3, $4, $5)`, [project, target, model, input.role, actor]);
      await client.query(
        `INSERT INTO buildverse_membership_audit
          (project_id, model_id, actor_user_id, target_user_id, action, previous_role, new_role)
         VALUES ($1, $2, $3, $4, 'grant', $5, $6)`,
        [project, model, actor, target, previous?.role ?? null, input.role]);
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original failure */ }
      throw error;
    } finally { client.release(); }
  }

  async revoke(input: MembershipRevocation): Promise<void> {
    const actor = input.actorUserId.trim();
    const target = input.targetUserId.trim();
    const project = input.projectId.trim();
    const model = input.modelId?.trim() || null;
    if (!actor || !target || !project || actor.length > 256 || target.length > 256 || project.length > 256 ||
        (model !== null && model.length > 256)) throw new Error("Invalid membership scope or identity");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [project]);
      const actorResult = await client.query<RoleRow>(
        `SELECT role FROM buildverse_project_memberships
          JOIN buildverse_account_credentials AS account
            ON account.user_id = buildverse_project_memberships.user_id AND account.status = 'active'
          WHERE buildverse_project_memberships.project_id = $1
            AND buildverse_project_memberships.user_id = $2
            AND buildverse_project_memberships.revoked_at IS NULL
            AND buildverse_project_memberships.model_id IS NULL
          ORDER BY CASE buildverse_project_memberships.role WHEN 'owner' THEN 2 WHEN 'admin' THEN 1 ELSE 0 END DESC
          LIMIT 1
          FOR SHARE OF account`,
        [project, actor]);
      const actorRole = actorResult.rows[0]?.role;
      if (actorRole !== "owner" && actorRole !== "admin") throw new Error("Forbidden: project owner or admin role required");
      const targetResult = await client.query<MembershipRow>(
        `SELECT membership_id, role FROM buildverse_project_memberships
          WHERE project_id = $1 AND user_id = $2 AND revoked_at IS NULL
            AND model_id IS NOT DISTINCT FROM $3 LIMIT 1`, [project, target, model]);
      const membership = targetResult.rows[0];
      if (!membership) throw new Error("Membership not found");
      if (actorRole === "admin" && (membership.role === "owner" || membership.role === "admin")) {
        throw new Error("Forbidden: admins cannot revoke owner or admin memberships");
      }
      if (membership.role === "owner" && !model) {
        const owners = await client.query<{ owner_count: number | string }>(
          `SELECT COUNT(*) AS owner_count FROM buildverse_project_memberships
            WHERE project_id = $1 AND model_id IS NULL AND role = 'owner' AND revoked_at IS NULL`,
          [project]);
        if (Number(owners.rows[0]?.owner_count ?? 0) <= 1) throw new Error("The project must retain at least one active owner");
      }
      await client.query(
        "UPDATE buildverse_project_memberships SET revoked_at = now() WHERE membership_id = $1 AND revoked_at IS NULL",
        [membership.membership_id]);
      if (!model) {
        const modelMemberships = await client.query<MembershipRow>(
          `SELECT membership_id, role FROM buildverse_project_memberships
            WHERE project_id = $1 AND user_id = $2 AND model_id IS NOT NULL AND revoked_at IS NULL`,
          [project, target]);
        for (const modelMembership of modelMemberships.rows) {
          await client.query(
            "UPDATE buildverse_project_memberships SET revoked_at = now() WHERE membership_id = $1 AND revoked_at IS NULL",
            [modelMembership.membership_id]);
          await client.query(
            `INSERT INTO buildverse_membership_audit
              (project_id, model_id, actor_user_id, target_user_id, action, previous_role, new_role)
             VALUES ($1, (SELECT model_id FROM buildverse_project_memberships WHERE membership_id = $2), $3, $4, 'revoke', $5, NULL)`,
            [project, modelMembership.membership_id, actor, target, modelMembership.role]);
        }
      }
      await client.query(
        `INSERT INTO buildverse_membership_audit
          (project_id, model_id, actor_user_id, target_user_id, action, previous_role, new_role)
         VALUES ($1, $2, $3, $4, 'revoke', $5, NULL)`,
        [project, model, actor, target, membership.role]);
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original failure */ }
      throw error;
    } finally { client.release(); }
  }
}
