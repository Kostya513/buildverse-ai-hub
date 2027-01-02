# ADR 0011: Dependency security baseline

- Status: Implemented on the working branch; post-commit CI verification running
- Date: 2027-01-02

## Context

The dependency audit identified vulnerable packages across the application and development toolchain. Blanket forced upgrades were rejected because they can cross major-version boundaries without compatibility review.

## Decision

Adopt the following candidate versions, each validated together in an isolated Node.js 20 CI run with a clean install, TypeScript checks, lint, PostgreSQL integration tests, and all production builds:

- Zod 4.6.7
- React Router DOM 7.18.8
- Vite 7.3.8
- @vitejs/plugin-react-swc 4.3.3
- Vitest 4.1.12
- jsdom 29.1.1
- Sucrase 3.35.1
- minimatch 11.0.25 for @typescript-eslint/typescript-estree
- postcss-selector-parser 6.1.6

Zod's record schema must use the explicit key and value schema signature. The application TypeScript configuration must explicitly include Node.js types and ES2022 library declarations for the validated toolchain.

## Verification

The isolated candidate configuration produced zero findings in both the full npm audit and the production-only npm audit. TypeScript, lint, PostgreSQL integration tests, and all five production builds passed.

The permanent migration is committed to the working branch only after the same checks are repeated against the permanent package manifest and lockfile. This decision does not imply public deployment or operational readiness.
