# BUILDVERSE — Supabase security review (migration-level)

**Review date:** 2026-12-18  
**Scope:** static review of all seven SQL migrations currently present in `supabase/migrations`.  
**Environment:** repository source only. No Supabase project was queried or changed.  
**Status:** findings require staging verification; this is not a penetration test or a complete database audit.

## Executive summary

The migration history establishes RLS on the reviewed application tables, but several policies are too broad for a multi-tenant construction platform. The most important issues are public object access in Storage, unrestricted public catalogue reads, anonymous support/contact inserts, and incomplete ownership checks on updates in the original migrations. A later branch migration adds explicit update checks for selected owner-scoped tables and binds messages to their parent chat, but it has not been applied to any database environment.

## Findings

| ID | Severity | Evidence in migration source | Risk / required action |
|---|---|---|---|
| DB-01 | Critical pending exposure review | `20260301102858...sql`: bucket `uploads` is created with `public = true`; SELECT policy permits anyone to read every object in the bucket | Private project/support/partner files may be publicly retrievable. Inventory every object and caller; move to private storage, signed URLs and path-scoped policies using a staged compatibility plan. |
| DB-02 | High | Same migration: authenticated INSERT policy checks only `bucket_id = 'uploads'`, not that the first path segment belongs to `auth.uid()` | Authenticated users may upload objects under another user's path or arbitrary prefixes. Enforce owner path and size/MIME constraints server-side; test all upload callers first. |
| DB-03 | High, data-dependent | `20260514102205...sql`: `products` and `contractors` have public SELECT policies with `USING (true)` | Every column in those rows is publicly readable, not just public profile fields. Inspect columns and intended publication state; expose curated public views or column-safe RPC/API instead. |
| DB-04 | High | `20260301102858...sql`: anonymous INSERT policies for support tickets and contact messages use `WITH CHECK (true)`; later migration only requires non-empty email/topic/message | Public endpoints can be abused for spam, storage exhaustion and unwanted content. Add server-side validation, rate limiting, CAPTCHA/abuse controls where appropriate, size limits and monitoring. |
| DB-05 | Medium/High | Original owner-scoped UPDATE policies generally have `USING (auth.uid() = user_id)` without explicit `WITH CHECK` | Explicitly constrain the resulting row to the same owner. The new hardening migration covers selected tables, but policy inventory must verify every owner-scoped table and all policy combinations. |
| DB-06 | High pending verification | `messages` original INSERT policy checked only `user_id`; branch hardening migration now checks that `chat_id` belongs to the caller | The fix exists only as a migration file. Apply to isolated staging after schema/policy validation and test cross-user chat IDs. |
| DB-07 | Medium | Public support/contact INSERT policies coexist with user-owned SELECT policies; anonymous submissions may use null user IDs | Ensure support staff access is deliberately modelled, authenticated user records cannot be forged, and personal data is not exposed through admin workflows. |
| DB-08 | High pending verification | A tracked `.env` file exists in the repository tree | Determine locally whether real credentials were ever committed; rotate any exposed credentials. History remediation is a separate coordinated operation. Never paste secrets into chat or issues. |

## Existing controls observed

- RLS is enabled in the reviewed migrations for profiles, chats, messages, notification preferences, partner applications, support tickets, privacy requests, cookie preferences, contact messages, projects, posts, products, contractors, investments, pages and notifications.
- Owner-scoped SELECT/INSERT/DELETE policies exist for many tables.
- The branch migration adds chat-parent ownership checks for message reads/inserts and explicit UPDATE `WITH CHECK` clauses for a subset of owner-scoped tables.
- These are source-level observations only; they do not prove the policies are currently deployed or effective in a remote database.

## Required verification matrix

Before a staging sign-off, create two independent users in two organizations and test at minimum:

1. User A cannot read, update, delete or infer User B's private rows.
2. User A cannot insert a message into User B's chat, even if `user_id` is forged.
3. User A cannot reassign ownership on UPDATE by changing `user_id`.
4. Anonymous users cannot read private Storage objects.
5. Authenticated User A cannot upload into User B's path or delete User B's objects.
6. Public product/contractor responses expose only deliberately published fields.
7. Anonymous support/contact endpoints resist oversized payloads, spam and repeated submissions.
8. Admin/support access is explicitly role-gated and audited.
9. Signed URLs expire and do not become permanent public links.
10. Every test is repeated after applying migrations to a disposable staging database.

## Safe remediation order

1. Confirm which Supabase project is development, staging and production; do not infer from a local config file.
2. Take and verify a restorable backup before any schema or policy change.
3. Trace all Storage upload/download/preview/delete callers and existing object naming conventions.
4. Design private Storage migration with compatibility reads, signed URL service and rollback.
5. Restrict public table exposure through reviewed views/API contracts.
6. Add abuse controls to public insert endpoints.
7. Apply branch SQL migrations only to disposable local/staging first; inspect resulting policies via database catalogue queries.
8. Run the adversarial matrix and capture evidence.
9. Only then schedule production migration with explicit owner approval and rollback window.

## Explicit non-actions

- No remote Supabase database was accessed or modified during this review.
- No migration was applied.
- No bucket was switched to private.
- No policy was dropped or replaced.
- No secret value was displayed, copied or recorded.
