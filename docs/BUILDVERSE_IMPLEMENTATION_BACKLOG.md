

**BV-BIM-IFC-003 first adapter slice:** added an injected web-ifc API adapter that opens/closes real IFC models, enumerates actual entity records, indexes IfcElement plus spatial-root entities, retains GlobalIds/type/name/description and reports missing IDs. It intentionally does not claim property-set, quantity-set, material, spatial-parent or geometry extraction; those remain explicit next slices. The package dependency is not yet installed or wired into the runtime.


**BV-BIM-IFC-004 first data extraction slice:** the adapter now requests recursive IFC property/type-property sets and material associations per indexed element, normalizes supported single-value properties and common quantity value fields, and maps spatial hierarchy parents back to IFC GlobalIds. Quantities without explicit units remain unitless; no project-unit inference or conversion is performed. Real IFC fixture verification and pinned package wiring remain pending.
