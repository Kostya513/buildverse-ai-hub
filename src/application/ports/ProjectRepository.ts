import type { CreateProjectInput, Project, UpdateProjectInput } from "@/domain/projects/Project";

export interface ProjectRepository {
  list(ownerId: string, includeArchived?: boolean): Promise<Project[]>;
  get(ownerId: string, projectId: string): Promise<Project | null>;
  create(input: CreateProjectInput): Promise<Project>;
  update(ownerId: string, projectId: string, updates: UpdateProjectInput, expectedRevision?: number): Promise<Project>;
  archive(ownerId: string, projectId: string): Promise<void>;
  remove(ownerId: string, projectId: string): Promise<void>;
  search(ownerId: string, query: string): Promise<Project[]>;
}
