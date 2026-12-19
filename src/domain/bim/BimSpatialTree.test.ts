import { describe, expect, it } from "vitest";
import type { BimElement } from "./BimModel";
import { buildBimSpatialTree } from "./BimSpatialTree";

const element = (
  globalId: string,
  ifcType: string,
  spatialParentGlobalId: string | null = null,
): BimElement => ({
  modelRevisionId: "revision-1",
  globalId,
  ifcType,
  name: globalId,
  description: null,
  spatialParentGlobalId,
  propertySets: [],
  quantities: [],
  materialNames: [],
});

describe("buildBimSpatialTree", () => {
  it("nests site, building, storey and contained elements", () => {
    const tree = buildBimSpatialTree([
      element("project", "IFCPROJECT"),
      element("site", "IFCSITE", "project"),
      element("building", "IFCBUILDING", "site"),
      element("storey", "IFCBUILDINGSTOREY", "building"),
      element("wall", "IFCWALL", "storey"),
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0].children[0].element.globalId).toBe("site");
    expect(tree[0].children[0].children[0].children[0].children[0].element.globalId).toBe("wall");
  });

  it("keeps elements with missing parents as roots", () => {
    const tree = buildBimSpatialTree([element("wall", "IFCWALL", "missing")]);
    expect(tree.map((node) => node.element.globalId)).toEqual(["wall"]);
  });

  it("breaks cyclic links without losing elements", () => {
    const tree = buildBimSpatialTree([
      element("a", "IFCBUILDING", "b"),
      element("b", "IFCBUILDINGSTOREY", "a"),
    ]);
    const ids: string[] = [];
    const visit = (nodes: typeof tree) => nodes.forEach((node) => {
      ids.push(node.element.globalId);
      visit(node.children);
    });
    visit(tree);
    expect(ids.sort()).toEqual(["a", "b"]);
  });
});
