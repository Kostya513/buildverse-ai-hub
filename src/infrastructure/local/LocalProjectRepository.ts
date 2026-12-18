import type { ProjectRepository } from "@/application/ports/ProjectRepository";
import type { CreateProjectInput, Project, UpdateProjectInput } from "@/domain/projects/Project";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface LocalProjectState { projects: Project[] }
interface LocalProjectRepositoryOptions {
  storage?: StorageLike;
  storageKey?: string;
  createId?: () => string;
  now?: () => string;
}

const emptyState = (): LocalProjectState => ({ projects: [] });
const browserStorage: StorageLike | undefined =
  typeof localStorage === "undefined" ? undefined : localStorage;

const validateProjectInput = (input: CreateProjectInput): void => {
  if (!input.ownerId.trim()) throw new Error("Project owner is required");
  if (!input.name.trim()) throw new Error("Project name cannot be empty");
  if (input.areaSqm != null && (!Number.isFinite(input.areaSqm) || input.areaSqm <= 0)) {
    throw new Error("Project area must be a positive number");
  }
  if (input.plannedStartDate && input.plannedEndDate && input.plannedEndDate < input.plannedStartDate) {
    throw new Error("Project end date cannot be earlier than start date");
  }
};

export class LocalProjectRepository implements ProjectRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private readonly createId: () => string;
  private readonly now: () => string;
  private memoryState = emptyState();

  constructor(options: LocalProjectRepositoryOptions = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-projects:v1";
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): LocalProjectState {
    if (!this.storage) return this.memoryState;
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return emptyState();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && "projects" in parsed && Array.isArray(parsed.projects)) {
        return parsed as LocalProjectState;
      }
    } catch {
      // Ignore corrupt local demo data; the next successful write replaces it.
    }
    return emptyState();
  }

  private write(state: LocalProjectState): void {
    this.memoryState = state;
    this.storage?.setItem(this.storageKey, JSON.stringify(state));
  }

  async list(ownerId: string, includeArchived = false): Promise<Project[]> {
    return this.read().projects
      .filter((project) => project.ownerId === ownerId && (includeArchived || project.status !== "archived"))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(ownerId: string, projectId: string): Promise<Project | null> {
    return this.read().projects.find((project) => project.id === projectId && project.ownerId === ownerId) ?? null;
  }

  async create(input: CreateProjectInput): Promise<Project> {
    validateProjectInput(input);
    const timestamp = this.now();
    const id = this.createId();
    const project: Project = {
      id,
      ownerId: input.ownerId,
      code: `BV-${timestamp.slice(0, 10).replaceAll("-", "")}-${id.slice(0, 6).toUpperCase()}`,
      name: input.name.trim(),
      description: input.description?.trim() ?? "",
      type: input.type,
      lifecycleStage: "idea",
      status: "draft",
      location: input.location ?? {},
      areaSqm: input.areaSqm ?? null,
      plannedStartDate: input.plannedStartDate ?? null,
      plannedEndDate: input.plannedEndDate ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
      revision: 1,
    };
    const state = this.read();
    this.write({ projects: [project, ...state.projects] });
    return project;
  }

  async update(ownerId: string, projectId: string, updates: UpdateProjectInput, expectedRevision?: number): Promise<Project> {
    const state = this.read();
    const current = state.projects.find((project) => project.id === projectId && project.ownerId === ownerId);
    if (!current) throw new Error("Project not found for this local owner");
    if (expectedRevision !== undefined && current.revision !== expectedRevision) {
      throw new Error("Project revision conflict: reload the project before saving");
    }
    const next = { ...current, ...updates, name: updates.name?.trim() ?? current.name,
      description: updates.description?.trim() ?? current.description,
      location: updates.location ? { ...current.location, ...updates.location } : current.location };
    if (!next.name) throw new Error("Project name cannot be empty");
    if (next.areaSqm != null && (!Number.isFinite(next.areaSqm) || next.areaSqm <= 0)) {
      throw new Error("Project area must be a positive number");
    }
    if (next.plannedStartDate && next.plannedEndDate && next.plannedEndDate < next.plannedStartDate) {
      throw new Error("Project end date cannot be earlier than start date");
    }
    const project: Project = { ...next, updatedAt: this.now(), revision: current.revision + 1 };
    this.write({ projects: state.projects.map((item) => item.id === projectId && item.ownerId === ownerId ? project : item) });
    return project;
  }

  async archive(ownerId: string, projectId: string): Promise<void> {
    await this.update(ownerId, projectId, { status: "archived" });
  }

  async remove(ownerId: string, projectId: string): Promise<void> {
    const state = this.read();
    this.write({ projects: state.projects.filter((project) => !(project.id === projectId && project.ownerId === ownerId)) });
  }

  async search(ownerId: string, query: string): Promise<Project[]> {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return [];
    return (await this.list(ownerId, true)).filter((project) =>
      [project.name, project.code, project.description, project.location.city, project.location.address]
        .some((value) => value?.toLocaleLowerCase().includes(normalized)),
    ).slice(0, 20);
  }
}
