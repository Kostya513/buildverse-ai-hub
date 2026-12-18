import type { BimElement } from "./BimModel";
import { isValidIfcGlobalId } from "./BimModel";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";

export interface BimTakeoffRule {
  id: string;
  ifcTypes: string[];
  productCategory: string;
  /** Exact IFC quantity name; no geometric inference is performed. */
  quantityName: string;
  /** Exact expected unit token. No implicit unit conversion is performed. */
  unit: string;
  /** Requirement attribute -> exact IFC property name. */
  specificationProperties?: Record<string, string>;
}

export interface BimTakeoffIssue {
  code:
    | "INVALID_RULE"
    | "INVALID_ELEMENT_ID"
    | "NO_MATCHING_RULE"
    | "AMBIGUOUS_RULE"
    | "QUANTITY_NOT_FOUND"
    | "AMBIGUOUS_QUANTITY"
    | "INVALID_QUANTITY"
    | "UNIT_MISMATCH"
    | "MISSING_SPECIFICATION";
  severity: "warning" | "error";
  message: string;
  elementGlobalId: string;
  ruleId?: string;
}

export interface BimTakeoffEvidence {
  requirementId: string;
  elementGlobalId: string;
  modelRevisionId: string;
  ifcType: string;
  quantityName: string;
  quantityValue: number;
  quantityUnit: string;
  sourcePropertyNames: string[];
}

export interface BimQuantityTakeoffResult {
  requirements: BimMaterialRequirement[];
  evidence: BimTakeoffEvidence[];
  issues: BimTakeoffIssue[];
  sourceElementCount: number;
  processedElementCount: number;
}

export interface RunBimQuantityTakeoffInput {
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  elements: readonly BimElement[];
  rules: readonly BimTakeoffRule[];
  createRequirementId: (elementGlobalId: string, ruleId: string) => string;
}

const normalize = (value: string): string => value.trim().toLocaleLowerCase();

const propertyValues = (element: BimElement) => element.propertySets.flatMap((set) =>
  set.properties.map((property) => ({ setName: set.name, ...property })),
);

/**
 * Deterministic, rule-driven IFC quantity extraction.
 * Only explicit IFC quantities with an exact name and unit are accepted.
 * No material-category inference, geometric calculation or unit conversion occurs.
 */
export const runBimQuantityTakeoff = (
  input: RunBimQuantityTakeoffInput,
): BimQuantityTakeoffResult => {
  const requirements: BimMaterialRequirement[] = [];
  const evidence: BimTakeoffEvidence[] = [];
  const issues: BimTakeoffIssue[] = [];
  const validRules = input.rules.filter((rule) => {
    const valid = Boolean(rule.id.trim() && rule.ifcTypes.length && rule.productCategory.trim() &&
      rule.quantityName.trim() && rule.unit.trim());
    if (!valid) {
      issues.push({
        code: "INVALID_RULE",
        severity: "error",
        message: "Takeoff rule requires an id, IFC type, product category, quantity name and unit",
        elementGlobalId: "",
        ruleId: rule.id,
      });
    }
    return valid;
  });

  for (const element of input.elements) {
    if (!isValidIfcGlobalId(element.globalId)) {
      issues.push({
        code: "INVALID_ELEMENT_ID",
        severity: "error",
        message: "Element has an invalid IFC GlobalId and cannot become a procurement source",
        elementGlobalId: element.globalId,
      });
      continue;
    }
    if (element.modelRevisionId !== input.modelRevisionId) {
      issues.push({
        code: "INVALID_ELEMENT_ID",
        severity: "error",
        message: "Element belongs to a different BIM model revision",
        elementGlobalId: element.globalId,
      });
      continue;
    }

    const matchingRules = validRules.filter((rule) =>
      rule.ifcTypes.some((type) => normalize(type) === normalize(element.ifcType)),
    );
    if (matchingRules.length === 0) {
      issues.push({
        code: "NO_MATCHING_RULE",
        severity: "warning",
        message: `No explicit procurement takeoff rule for IFC type ${element.ifcType}`,
        elementGlobalId: element.globalId,
      });
      continue;
    }
    if (matchingRules.length > 1) {
      issues.push({
        code: "AMBIGUOUS_RULE",
        severity: "error",
        message: "More than one takeoff rule matches this IFC type; configure a deterministic rule set",
        elementGlobalId: element.globalId,
      });
      continue;
    }

    const [rule] = matchingRules;
    const quantities = element.quantities.filter((quantity) =>
      normalize(quantity.name) === normalize(rule.quantityName),
    );
    if (quantities.length === 0) {
      issues.push({
        code: "QUANTITY_NOT_FOUND",
        severity: "warning",
        message: `IFC quantity "${rule.quantityName}" is not present; no quantity was estimated`,
        elementGlobalId: element.globalId,
        ruleId: rule.id,
      });
      continue;
    }
    if (quantities.length > 1) {
      issues.push({
        code: "AMBIGUOUS_QUANTITY",
        severity: "error",
        message: `Multiple IFC quantities named "${rule.quantityName}" were found`,
        elementGlobalId: element.globalId,
        ruleId: rule.id,
      });
      continue;
    }

    const [quantity] = quantities;
    if (!Number.isFinite(quantity.value) || quantity.value <= 0) {
      issues.push({
        code: "INVALID_QUANTITY",
        severity: "error",
        message: "IFC quantity must be a positive finite number",
        elementGlobalId: element.globalId,
        ruleId: rule.id,
      });
      continue;
    }
    if (!quantity.unit || normalize(quantity.unit) !== normalize(rule.unit)) {
      issues.push({
        code: "UNIT_MISMATCH",
        severity: "error",
        message: `IFC quantity unit "${quantity.unit ?? "missing"}" does not exactly match rule unit "${rule.unit}"`,
        elementGlobalId: element.globalId,
        ruleId: rule.id,
      });
      continue;
    }

    const props = propertyValues(element);
    const specification: Record<string, string | number | boolean> = {};
    const missing: string[] = [];
    const sourcePropertyNames: string[] = [];
    for (const [attribute, propertyName] of Object.entries(rule.specificationProperties ?? {})) {
      const matches = props.filter((property) => normalize(property.name) === normalize(propertyName));
      if (matches.length !== 1) {
        missing.push(attribute);
        continue;
      }
      const value = matches[0].value;
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        missing.push(attribute);
        continue;
      }
      specification[attribute] = value;
      sourcePropertyNames.push(`${matches[0].setName}.${matches[0].name}`);
    }
    if (missing.length) {
      issues.push({
        code: "MISSING_SPECIFICATION",
        severity: "warning",
        message: `Required technical properties are missing or ambiguous: ${missing.join(", ")}`,
        elementGlobalId: element.globalId,
        ruleId: rule.id,
      });
      continue;
    }

    const requirementId = input.createRequirementId(element.globalId, rule.id);
    if (!requirementId.trim()) {
      issues.push({
        code: "INVALID_RULE",
        severity: "error",
        message: "Requirement id factory returned an empty identifier",
        elementGlobalId: element.globalId,
        ruleId: rule.id,
      });
      continue;
    }
    requirements.push({
      id: requirementId,
      ownerId: input.ownerId,
      projectId: input.projectId,
      modelRevisionId: input.modelRevisionId,
      elementGlobalId: element.globalId,
      productCategory: rule.productCategory,
      specification,
      quantity: quantity.value,
      unit: rule.unit,
      requiredBy: null,
      status: "draft",
    });
    evidence.push({
      requirementId,
      elementGlobalId: element.globalId,
      modelRevisionId: input.modelRevisionId,
      ifcType: element.ifcType,
      quantityName: quantity.name,
      quantityValue: quantity.value,
      quantityUnit: quantity.unit,
      sourcePropertyNames,
    });
  }

  return {
    requirements,
    evidence,
    issues,
    sourceElementCount: input.elements.length,
    processedElementCount: requirements.length,
  };
};
