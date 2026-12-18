

### IFC import boundary hardening

- The checksum and parser ports receive independent copies of source bytes. The original caller-owned IFC buffer is protected from provider-side mutation; a regression test covers misbehaving implementations.
