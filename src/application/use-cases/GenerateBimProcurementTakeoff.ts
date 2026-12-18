import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import {
  runBimQuantityTakeoff,
  type BimQuantityTakeoffResult,
  type BimTakeoffRule,
} from "@/domain/bim/BimQuantityTakeoff";
import type { BimElement } from "@/domain/bim/BimModel";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";

export interface GenerateBimProcurementTakeoffInput {
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  elements: readonly BimElement[];
  rules: readonly BimTakeoffRule[];
  createRequirementId: (elementGlobalId: string, ruleId: string) => string;
}

export interface GenerateBimProcurementTakeoffResult {
  takeoff: BimQuantityTakeoffResult;
  persistedRequirements: BimMaterialRequirement[];
  persistenceFailures: Array<{ requirementId: string; message: string }>;
}

/**
 * Application orchestration: derive draft requirements from a parsed IFC revision
 * and persist them through the market repository. Approval remains a separate action.
 */
export const generateBimProcurementTakeoff = async (
  input: GenerateBimProcurementTakeoffInput,
  marketRepository: ConstructionMarketRepository,
): Promise<GenerateBimProcurementTakeoffResult> => {
  const takeoff = runBimQuantityTakeoff(input);
  const persistedRequirements: BimMaterialRequirement[] = [];
  const persistenceFailures: Array<{ requirementId: string; message: string }> = [];

  for (const requirement of takeoff.requirements) {
    try {
      const persisted = await marketRepository.saveRequirement(requirement);
      persistedRequirements.push(persisted);
    } catch (error) {
      persistenceFailures.push({
        requirementId: requirement.id,
        message: error instanceof Error ? error.message : "Unknown persistence error",
      });
    }
  }

  return { takeoff, persistedRequirements, persistenceFailures };
};
