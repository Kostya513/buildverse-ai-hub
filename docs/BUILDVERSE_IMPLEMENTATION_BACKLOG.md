

**BV-BIM-IFC-002 hardening (2026-12-18):** Checksum and parser dependencies receive defensive copies of source bytes; regression coverage proves the caller's original IFC buffer remains unchanged even if an injected provider mutates its input. Concrete parser and persistence remain open.
