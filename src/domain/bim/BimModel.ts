export type BimModelStatus = "draft" | "importing" | "ready" | "ready_with_warnings" | "failed" | "archived";
export type BimRevisionStatus = "queued" | "processing" | "ready" | "ready_with_warnings" | "failed";

export type IfcScalarValue = string | number | boolean | null;

export interface IfcPropertyValue {
  name: string;
  value: IfcScalarValue;
  valueType?: string;
  unit?: string;
}

export interface IfcPropertySet {
  name: string;
  globalId?: string;
  properties: IfcPropertyValue[];
}

export interface IfcQuantity {
  name: string;
  value: number;
  quantityType: string;
  unit?: string;
}

export interface BimElement {
  modelRevisionId: string;
  globalId: string;
  ifcType: string;
  name: string | null;
  description: string | null;
  predefinedType?: string;
  spatialParentGlobalId?: string | null;
  propertySets: IfcPropertySet[];
  quantities: IfcQuantity[];
  materialNames: string[];
  geometryAssetKey?: string | null;
}

export interface BimValidationIssue {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  elementGlobalId?: string;
}

export interface BimModelRevision {
  id: string;
  modelId: string;
  revisionNumber: number;
  sourceDocumentId: string;
  sourceDocumentRevisionId: string;
  sourceChecksum: string;
  ifcSchema: string;
  importer: string;
  importerVersion: string;
  status: BimRevisionStatus;
  elementCount: number;
  validationIssues: BimValidationIssue[];
  createdAt: string;
  completedAt: string | null;
}

export interface BimModel {
  id: string;
  ownerId: string;
  projectId: string;
  title: string;
  sourceDocumentId: string;
  currentRevisionId: string | null;
  status: BimModelStatus;
  createdAt: string;
  updatedAt: string;
}

export const isValidIfcGlobalId = (value: string): boolean =>
  /^[0-3][0-9A-Za-z_$]{21}$/.test(value);

export const assertUniqueIfcGlobalIds = (elements: readonly BimElement[]): void => {
  const seen = new Set<string>();
  for (const element of elements) {
    if (!isValidIfcGlobalId(element.globalId)) {
      throw new Error(`Invalid IFC GlobalId: ${element.globalId}`);
    }
    if (seen.has(element.globalId)) {
      throw new Error(`Duplicate IFC GlobalId: ${element.globalId}`);
    }
    seen.add(element.globalId);
  }
};
