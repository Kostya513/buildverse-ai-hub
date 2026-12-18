

**IFC header gate hardening:** schema family classification now accepts only explicit IFC2X3/IFC4/IFC4X3 release identifiers (including known TC1 forms) rather than arbitrary prefix matches. Header parsing requires the actual HEADER section and finds its ENDSEC only after that section begins; regression tests cover lookalike schema names and malformed section boundaries.
