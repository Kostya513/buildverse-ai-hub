import type { BimElement } from "@/domain/bim/BimModel";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import { assertValidBimMaterialRequirement } from "@/domain/market/ConstructionMarket";

export interface BimTakeoffRule {
  id: string;
  ifcTypes: string[];
  quantityName: string;
  unit: string;
  productCategory: string;
  /** Explicit IFC property names to copy into the procurement specification. */
  specificationProperties?: Record<string, string>;
}

export interface BimTakeoffContext {
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  requiredBy?: string | null;
  createId?: (element: BimElement, rule: BimTakeoffRule) => string;
}

export interface BimTakeoffIssue {
  elementGlobalId: string;
  ruleId: string;
  code: "quantity_missing" | "unit_mismatch" | "property_missing" | "duplicate_rule";
  message: string;
}

export interface BimTakeoffResult {
  requirements: BimMaterialRequirement[];
  issues: BimTakeoffIssue[];
}

const normalize = (value: string): string => value.trim().toLocaleLowerCase();

const findProperty = (element: BimElement, propertyName: string): string | number | boolean | undefined => {
  for (const propertySet of element.propertySets) {
    const property = propertySet.properties.find((item) => normalize(item.name) === normalize(propertyName));
    if (property && (typeof property.value === "string" || typeof property.value === "number" || typeof property.value === "boolean")) {
      return property.value;
    }
  }
  return undefined;
};

/**
 * Creates procurement requirement drafts only from explicit takeoff rules and
 * quantities present in the parsed IFC model. It never estimates missing values.
 */
export const buildBimTakeoff = (
  elements: readonly BimElement[],
  rules: readonly BimTakeoffRule[],
  context: BimTakeoffContext,
): BimTakeoffResult => {
  if (!context.ownerId.trim() || !context.projectId.trim() || !context.modelRevisionId.trim()) {
    throw new Error("Takeoff owner, project and model revision are required");
  }

  const requirements: BimMaterialRequirement[] = [];
  const issues: BimTakeoffIssue[] = [];
  const seenRules = new Set<string>();

  for (const rule of rules) {
    if (seenRules.has(rule.id)) {
      issues.push({
        elementGlobalId: "",
        ruleId: rule.id,
        code: "duplicate_rule",
        message: "Duplicate takeoff rule id was ignored",
      });
      continue;
    }
    seenRules.add(rule.id);

    for (const element of elements) {
      if (element.modelRevisionId !== context.modelRevisionId ||
          !rule.ifcTypes.some((type) => normalize(type) === normalize(element.ifcType))) continue;

      const quantity = element.quantities.find((item) => normalize(item.name) === normalize(rule.quantityName));
      if (!quantity) {
        issues.push({
          elementGlobalId: element.globalId, ruleId: rule.id, code: "quantity_missing",
          message: `IFC quantity "${rule.quantityName}" is not present; no quantity was estimated`,
        });
        continue;
      }
      if (!quantity.unit || normalize(quantity.unit) !== normalize(rule.unit)) {
        issues.push({
          elementGlobalId: element.globalId, ruleId: rule.id, code: "unit_mismatch",
          message: `IFC quantity unit does not match configured unit "${rule.unit}"`,
        });
        continue;
      }
      if (!Number.isFinite(quantity.value) || quantity.value <= 0) {
        issues.push({
          elementGlobalId: element.globalId, ruleId: rule.id, code: "quantity_missing",
          message: "IFC quantity must be a positive finite value",
        });
        continue;
      }

      const specification: Record<string, string | number | boolean> = {};
      let missingProperty: string | null = null;
      for (const [targetKey, sourceName] of Object.entries(rule.specificationProperties ?? {})) {
        const value = findProperty(element, sourceName);
        if (value === undefined) {
          missingProperty = sourceName;
          break;
        }
        specification[targetKey] = value;
      }
      if (missingProperty) {
        issues.push({
          elementGlobalId: element.globalId, ruleId: rule.id, code: "property_missing",
          message: `Required IFC property "${missingProperty}" is missing; requirement draft was not created`,
        });
        continue;
      }

      const requirement: BimMaterialRequirement = {
        id: context.createId?.(element, rule) ??
          `takeoff:${context.modelRevisionId}:${element.globalId}:${rule.id}`,
        ownerId: context.ownerId,
        projectId: context.projectId,
        modelRevisionId: context.modelRevisionId,
        elementGlobalId: element.globalId,
        productCategory: rule.productCategory,
        specification,
        quantity: quantity.value,
        unit: rule.unit,
        requiredBy: context.requiredBy ?? null,
        status: "draft",
      };
      assertValidBimMaterialRequirement(requirement);
      requirements.push(requirement);
    }
  }

  return { requirements, issues };
};
