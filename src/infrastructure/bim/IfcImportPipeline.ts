import type { IfcParser } from "@/application/ports/IfcParser";
import { importIfcModel, type ImportIfcModelResult } from "@/application/use-cases/ImportIfcModel";
import { prepareIfcUpload, type IfcUploadPolicy } from "./IfcFileIntake";

export type IfcImportStage = "validating_file" | "calculating_checksum" | "parsing_model" | "validating_model" | "completed";

export interface IfcImportProgress {
  stage: IfcImportStage;
  completed: number;
  total: number;
  parserPhase?: string;
}

export interface IfcImportPipelineResult {
  fileName: string;
  fileSizeBytes: number;
  lastModified: number;
  model: ImportIfcModelResult;
}

export interface IfcImportPipelineDependencies {
  parser: IfcParser;
  checksum: (bytes: Uint8Array) => Promise<string>;
}

export interface IfcImportPipelineOptions {
  modelRevisionId: string;
  signal?: AbortSignal;
  includeGeometry?: boolean;
  uploadPolicy?: IfcUploadPolicy;
  onProgress?: (progress: IfcImportProgress) => void;
}

/**
 * Single orchestration boundary for browser IFC intake and validated parsing.
 * Persistence is deliberately not implied: callers must commit the result and
 * original source through an authorized, transactional server repository.
 */
export const runIfcImportPipeline = async (
  file: File,
  options: IfcImportPipelineOptions,
  dependencies: IfcImportPipelineDependencies,
): Promise<IfcImportPipelineResult> => {
  options.onProgress?.({ stage: "validating_file", completed: 0, total: 4 });
  const prepared = await prepareIfcUpload(file, {
    policy: options.uploadPolicy,
    signal: options.signal,
  });
  options.onProgress?.({ stage: "calculating_checksum", completed: 1, total: 4 });
  options.onProgress?.({ stage: "parsing_model", completed: 2, total: 4 });

  const model = await importIfcModel({
    bytes: prepared.bytes,
    modelRevisionId: options.modelRevisionId,
    signal: options.signal,
    includeGeometry: options.includeGeometry ?? true,
    onProgress: (progress) => {
      if (progress.phase === "preflight") {
        options.onProgress?.({ stage: "calculating_checksum", completed: 1, total: 4 });
      } else if (progress.phase === "validated") {
        options.onProgress?.({ stage: "validating_model", completed: 3, total: 4 });
      } else {
        options.onProgress?.({
          stage: "parsing_model",
          completed: Math.min(2, 1 + progress.completed / Math.max(progress.total, 1)),
          total: 4,
          parserPhase: progress.phase,
        });
      }
    },
  }, dependencies);

  options.onProgress?.({ stage: "completed", completed: 4, total: 4 });
  return {
    fileName: prepared.fileName,
    fileSizeBytes: prepared.sizeBytes,
    lastModified: prepared.lastModified,
    model,
  };
};
