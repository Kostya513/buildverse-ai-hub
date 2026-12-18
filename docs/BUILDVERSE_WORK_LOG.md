
- Added `inspectIfcHeader` as the first executable IFC import gate. It validates the STEP signature, bounded HEADER section, declared FILE_SCHEMA and classifies IFC2X3/IFC4/IFC4X3 without pretending to parse entities or geometry. Unknown schemas remain explicit and are rejected by the compatibility gate. Added tests for valid families, malformed/truncated files and bounded scanning.
