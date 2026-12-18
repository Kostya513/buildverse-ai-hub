

- Hardened IFC import byte ownership: checksum and parser providers now receive independent byte copies, so injected implementations cannot mutate the caller's canonical IFC source buffer. Added a regression test with deliberately mutating providers.
