import type { BimElement } from "./BimModel";

export interface BimSpatialTreeNode {
  element: BimElement;
  children: BimSpatialTreeNode[];
  relation: "spatial" | "contained" | "unassigned";
}

const SPATIAL_CONTAINER_TYPES = new Set([
  "IFCPROJECT",
  "IFCSITE",
  "IFCBUILDING",
  "IFCBUILDINGSTOREY",
  "IFCSPACE",
]);

/**
 * Builds a deterministic, cycle-safe tree from IFC spatial containment links.
 * Broken or cyclic links are kept visible in an unassigned root instead of
 * being silently dropped or causing recursive traversal.
 */
export const buildBimSpatialTree = (elements: readonly BimElement[]): BimSpatialTreeNode[] => {
  const byId = new Map(elements.map((element) => [element.globalId, element] as const));
  const nodes = new Map<string, BimSpatialTreeNode>(
    elements.map((element) => [
      element.globalId,
      {
        element,
        children: [],
        relation: SPATIAL_CONTAINER_TYPES.has(element.ifcType.toUpperCase()) ? "spatial" : "contained",
      },
    ]),
  );
  const roots: BimSpatialTreeNode[] = [];
  const parentById = new Map<string, string>();

  for (const element of elements) {
    const parentId = element.spatialParentGlobalId;
    if (!parentId || !byId.has(parentId) || parentId === element.globalId) {
      roots.push(nodes.get(element.globalId)!);
      continue;
    }
    parentById.set(element.globalId, parentId);
  }

  // Reject the edge that closes a cycle; all affected nodes remain reachable.
  for (const [childId, parentId] of parentById) {
    let cursor: string | undefined = parentId;
    const visited = new Set([childId]);
    let cyclic = false;
    while (cursor) {
      if (visited.has(cursor)) {
        cyclic = true;
        break;
      }
      visited.add(cursor);
      cursor = parentById.get(cursor);
    }
    if (cyclic) {
      roots.push(nodes.get(childId)!);
      parentById.delete(childId);
    }
  }

  for (const [childId, parentId] of parentById) {
    nodes.get(parentId)!.children.push(nodes.get(childId)!);
  }

  const attached = new Set<string>();
  const mark = (node: BimSpatialTreeNode) => {
    if (attached.has(node.element.globalId)) return;
    attached.add(node.element.globalId);
    node.children.forEach(mark);
  };
  roots.forEach(mark);
  for (const node of nodes.values()) {
    if (!attached.has(node.element.globalId)) {
      node.relation = "unassigned";
      roots.push(node);
      mark(node);
    }
  }

  const sort = (items: BimSpatialTreeNode[]) => {
    items.sort((a, b) =>
      a.element.ifcType.localeCompare(b.element.ifcType)
      || (a.element.name ?? "").localeCompare(b.element.name ?? "")
      || a.element.globalId.localeCompare(b.element.globalId),
    );
    items.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
};
