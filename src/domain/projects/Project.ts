export type ProjectType = "private_house" | "residential" | "commercial" | "industrial" | "infrastructure" | "other";
export type ProjectLifecycleStage = "idea" | "site_selection" | "concept" | "design" | "documentation" | "construction" | "commissioning" | "operation";
export type ProjectStatus = "draft" | "active" | "on_hold" | "completed" | "archived";

export interface ProjectLocation {
  country?: string;
  region?: string;
  city?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  cadastralNumber?: string;
}

export interface Project {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  description: string;
  type: ProjectType;
  lifecycleStage: ProjectLifecycleStage;
  status: ProjectStatus;
  location: ProjectLocation;
  areaSqm: number | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface CreateProjectInput {
  ownerId: string;
  name: string;
  description?: string;
  type: ProjectType;
  location?: ProjectLocation;
  areaSqm?: number | null;
  plannedStartDate?: string | null;
  plannedEndDate?: string | null;
}

export type UpdateProjectInput = Partial<Pick<Project,
  "name" | "description" | "type" | "lifecycleStage" | "status" |
  "location" | "areaSqm" | "plannedStartDate" | "plannedEndDate"
>>;
