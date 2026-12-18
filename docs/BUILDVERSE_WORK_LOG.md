
- Added `importIfcModel` application boundary: bounded IFC header preflight, SHA-256 provenance, replaceable parser invocation, cancellation propagation, schema/provenance checks, revision consistency, unique GlobalIds and spatial-root referential integrity. Parser and checksum are injected ports; this does not yet include a concrete IFC parser or persistence adapter.
