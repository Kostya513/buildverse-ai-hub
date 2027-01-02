# Third-party dependency license review

Review date: 2027-01-02  
Scope: the installed dependency tree represented by the repository's npm lockfile.

## Dependency tree

The current lockfile contains 661 installed package entries. The review found no package name installed at multiple versions. CI now checks this condition on every run and fails if a duplicate-version package name appears; any future exception must be reviewed before the gate is changed.

## License metadata gaps

Three package entries do not contain a `license` field in the current lockfile. This is a metadata gap, not evidence that the packages are unlicensed.

| Package | Locked version | Available license evidence | Review status |
|---|---:|---|---|
| class-variance-authority | 0.7.1 | npm package metadata identifies Apache-2.0. See https://www.npmjs.com/package/class-variance-authority/v/0.7.1 | License identified; lockfile metadata gap |
| lucide-react | 0.462.0 | Lucide project states that Lucide is licensed under ISC. See https://github.com/lucide-icons/lucide | License identified at project level; confirm the exact historical package tarball before distribution |
| webgl-constants | 1.1.1 | Package README states MIT, while the npm package page displays License: none. See https://github.com/TimvanScherpenzeel/webgl-constants/blob/master/package.json and https://www.npmjs.com/package/webgl-constants | Metadata conflict; legal/procurement review required before relying on MIT classification |

## Policy

- Do not infer a license from package popularity, source language, or transitive dependency status.
- Preserve upstream license files and notices in any distributed product.
- Resolve missing or conflicting metadata against the exact locked package tarball and its included LICENSE/NOTICE files before commercial distribution.
- A clean npm audit does not establish license compliance.
- CI generates a CycloneDX SBOM and uploads it as a build artifact for traceability. The SBOM is an inventory, not a legal opinion or a substitute for license review.
