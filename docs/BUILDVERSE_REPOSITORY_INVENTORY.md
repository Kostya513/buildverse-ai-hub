

**BV-BIM-IFC-003 first adapter slice:** added an injected web-ifc API adapter that opens/closes real IFC models, enumerates actual entity records, indexes IfcElement plus spatial-root entities, retains GlobalIds/type/name/description and reports missing IDs. It intentionally does not claim property-set, quantity-set, material, spatial-parent or geometry extraction; those remain explicit next slices. The package dependency is not yet installed or wired into the runtime.
