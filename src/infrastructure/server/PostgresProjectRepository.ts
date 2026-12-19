import type { ProjectRepository } from "@/application/ports/ProjectRepository";
import type { CreateProjectInput, Project, ProjectLifecycleStage, ProjectStatus, ProjectType, UpdateProjectInput } from "@/domain/projects/Project";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

interface ProjectRow {
  id: string; owner_id: string; code: string; name: string; description: string;
  project_type: ProjectType; lifecycle_stage: ProjectLifecycleStage; status: ProjectStatus;
  location_json: Project["location"] | string; area_sqm: number | string | null;
  planned_start_date: string | Date | null; planned_end_date: string | Date | null;
  created_at: string | Date; updated_at: string | Date; revision: number;
}
const dateOnly = (value: string | Date | null): string | null => value === null ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
const timestamp = (value: string | Date): string => value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const mapProject = (row: ProjectRow): Project => ({
  id: row.id, ownerId: row.owner_id, code: row.code, name: row.name, description: row.description,
  type: row.project_type, lifecycleStage: row.lifecycle_stage, status: row.status,
  location: typeof row.location_json === "string" ? JSON.parse(row.location_json) as Project["location"] : row.location_json,
  areaSqm: row.area_sqm === null ? null : Number(row.area_sqm),
  plannedStartDate: dateOnly(row.planned_start_date), plannedEndDate: dateOnly(row.planned_end_date),
  createdAt: timestamp(row.created_at), updatedAt: timestamp(row.updated_at), revision: row.revision,
});
const validate = (input: CreateProjectInput): void => {
  if (!input.ownerId.trim() || !input.name.trim() || input.name.trim().length > 200) throw new Error("Project owner and a project name of 1–200 characters are required");
  if (input.areaSqm != null && (!Number.isFinite(input.areaSqm) || input.areaSqm <= 0)) throw new Error("Project area must be a positive number");
  if (input.plannedStartDate && input.plannedEndDate && input.plannedEndDate < input.plannedStartDate) throw new Error("Project end date cannot be earlier than start date");
  if (!["private_house","residential","commercial","industrial","infrastructure","other"].includes(input.type)) throw new Error("Project type is invalid");
};
export class PostgresProjectRepository implements ProjectRepository {
  constructor(private readonly pool: BimSqlPool, private readonly createId: () => string = () => crypto.randomUUID()) {}
  async list(ownerId: string, includeArchived = false): Promise<Project[]> {
    if (!ownerId.trim()) throw new Error("Authenticated user is required");
    const client = await this.pool.connect();
    try {
      const result = await client.query<ProjectRow>(
        `SELECT p.* FROM buildverse_projects p
          JOIN buildverse_project_memberships m ON m.project_id = p.id AND m.user_id = $1
            AND m.model_id IS NULL AND m.revoked_at IS NULL
          WHERE ($2::boolean OR p.status <> 'archived')
          ORDER BY p.updated_at DESC, p.id`, [ownerId, includeArchived]);
      return result.rows.map(mapProject);
    } finally { client.release(); }
  }
  async get(ownerId: string, projectId: string): Promise<Project | null> {
    if (!ownerId.trim() || !projectId.trim()) return null;
    const client = await this.pool.connect();
    try {
      // Authorization and project retrieval share one PostgreSQL statement
      // snapshot, so a separate membership pre-check cannot go stale.
      const result = await client.query<ProjectRow>(
        `SELECT p.* FROM buildverse_projects p
          WHERE p.id = $2 AND EXISTS (
            SELECT 1 FROM buildverse_project_memberships m
            WHERE m.project_id = p.id AND m.user_id = $1
              AND m.model_id IS NULL AND m.revoked_at IS NULL
          )`,
        [ownerId, projectId],
      );
      return result.rows[0] ? mapProject(result.rows[0]) : null;
    } finally { client.release(); }
  }
  async create(input: CreateProjectInput): Promise<Project> {
    validate(input);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const id = this.createId();
      const now = new Date();
      const code = `BV-${now.toISOString().slice(0,10).replace(/-/g,"")}-${id.slice(0,6).toUpperCase()}`;
      const result = await client.query<ProjectRow>(
        `INSERT INTO buildverse_projects
          (id, owner_id, code, name, description, project_type, location_json, area_sqm, planned_start_date, planned_end_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10) RETURNING *`,
        [id,input.ownerId,code,input.name.trim(),input.description?.trim() ?? "",input.type,JSON.stringify(input.location ?? {}),input.areaSqm ?? null,input.plannedStartDate ?? null,input.plannedEndDate ?? null]);
      await client.query(
        `INSERT INTO buildverse_project_memberships (project_id,user_id,model_id,role,granted_by)
         VALUES ($1,$2,NULL,'owner',$2)`, [id,input.ownerId]);
      await client.query("COMMIT");
      return mapProject(result.rows[0]);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original error */ }
      throw error;
    } finally { client.release(); }
  }
  async update(ownerId: string, projectId: string, updates: UpdateProjectInput, expectedRevision?: number): Promise<Project> {
    const client = await this.pool.connect();
    try {
      // Lock the active project membership in the same transaction as the write.
      // This prevents a concurrent revocation from racing between authorization
      // and the project update (TOCTOU).
      await client.query("BEGIN");
      const membership = await client.query<{ role: string }>(
        `SELECT role FROM buildverse_project_memberships
          WHERE user_id = $1 AND project_id = $2 AND model_id IS NULL AND revoked_at IS NULL
          ORDER BY CASE role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END DESC
          LIMIT 1 FOR UPDATE`,
        [ownerId, projectId],
      );
      if (!membership.rows[0] || !["owner", "admin", "editor"].includes(membership.rows[0].role)) {
        throw new Error("Forbidden: project edit membership required");
      }
      const result = await client.query<ProjectRow>(
        `UPDATE buildverse_projects SET
          name = COALESCE($3,name), description = COALESCE($4,description), project_type = COALESCE($5,project_type),
          lifecycle_stage = COALESCE($6,lifecycle_stage), status = COALESCE($7,status),
          location_json = CASE WHEN $8::jsonb IS NULL THEN location_json ELSE location_json || $8::jsonb END,
          area_sqm = CASE WHEN $9 THEN $10 ELSE area_sqm END,
          planned_start_date = CASE WHEN $11 THEN $12::date ELSE planned_start_date END,
          planned_end_date = CASE WHEN $13 THEN $14::date ELSE planned_end_date END,
          updated_at = now(), revision = revision + 1
         WHERE id = $1 AND owner_id = $2 AND ($15::integer IS NULL OR revision = $15)
         RETURNING *`,
        [projectId,ownerId,updates.name?.trim() ?? null,updates.description?.trim() ?? null,updates.type ?? null,updates.lifecycleStage ?? null,updates.status ?? null,updates.location ? JSON.stringify(updates.location) : null,updates.areaSqm !== undefined,updates.areaSqm ?? null,updates.plannedStartDate !== undefined,updates.plannedStartDate ?? null,updates.plannedEndDate !== undefined,updates.plannedEndDate ?? null,expectedRevision ?? null]);
      if (!result.rows[0]) throw new Error("Project not found, access denied, or revision conflict");
      await client.query("COMMIT");
      return mapProject(result.rows[0]);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original error */ }
      throw error;
    } finally { client.release(); }
  }
  async archive(ownerId: string, projectId: string): Promise<void> { await this.update(ownerId,projectId,{status:"archived"}); }
  async remove(): Promise<void> { throw new Error("Project deletion is disabled; archive the project to preserve its audit and BIM history"); }
  async search(ownerId: string, query: string): Promise<Project[]> {
    const normalized = query.trim();
    if (!normalized) return [];
    const client = await this.pool.connect();
    try {
      const result = await client.query<ProjectRow>(
        `SELECT p.* FROM buildverse_projects p JOIN buildverse_project_memberships m
          ON m.project_id=p.id AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL
          WHERE p.status <> 'archived' AND to_tsvector('simple',p.name || ' ' || p.code || ' ' || p.description) @@ plainto_tsquery('simple',$2)
          ORDER BY p.updated_at DESC LIMIT 20`, [ownerId,normalized]);
      return result.rows.map(mapProject);
    } finally { client.release(); }
  }
}
