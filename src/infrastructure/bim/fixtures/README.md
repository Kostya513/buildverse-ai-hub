# IFC parser integration fixtures

These files are retained as unmodified third-party test fixtures. They are used only by automated parser integration tests; they are not production catalogue or project data.

- `ifc4-wall-window.ifc`: copied unchanged from buildingSMART/Certification-datasets, path `IFC 4.0.2.1 (IFC 4 ADD2 TC1)/ISO Spec - ReferenceView_V1.2/wall-with-opening-and-window.ifc`. The source repository states that its contents are licensed under Creative Commons Attribution 4.0 International (CC BY 4.0). Source: https://github.com/buildingSMART/Certification-datasets
- `ifc4x3-wall.ifc`: copied unchanged from buildingSMART/IFC4.x-specification-models, path `models/building-elements/wall-extrusion/wall-extruded-solid.ifc`. The source project identifies its specification models as CC BY-ND 4.0; this fixture is retained without modifications. Source: https://github.com/buildingSMART/IFC4.x-specification-models

The IFC4X3 fixture declares `IFC4X3_ADD2`. Tests assert the parser-reported schema, expected product GlobalIds, spatial roots, and non-empty extracted geometry. These checks are parser compatibility tests, not a claim that the source files pass every independent buildingSMART certification or validation rule.
