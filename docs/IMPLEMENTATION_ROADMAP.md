# Kinova — Antigravity Implementation Roadmap

**Purpose:** phased execution plan optimized for a quick, honest deployment.  
**Rule:** inspect before changing; deploy early; test every phase; do not fake integrations.

## How to use this roadmap

Give Antigravity one phase at a time. Ask it to:
1. Inspect current code and report relevant files before editing.
2. Implement only the current phase.
3. Run lint, typecheck, build and relevant tests.
4. Report changed files, commands run, test results and remaining risks.
5. Stop at the phase exit criteria and wait for approval.

Do not ask it to implement all phases in one prompt.

## Phase 0 — Audit (no broad code changes)
- Inspect repository and current branch.
- Identify frontend/backend/database setup and package manager.
- Identify existing auth, routes, schema, migrations and tests.
- Check whether the current app already runs.
- Identify required environment variables without printing secret values.
- Recommend hosting targets based on persistent worker support.
- Return an audit and smallest-change plan.

**Gate:** approve the plan before edits.

## Phase 1 — First deployment
- Preserve existing code and stack.
- Ensure frontend production build works.
- Ensure API starts and exposes `/health`.
- Add Supabase Auth and Express token verification if not already present.
- Add PostgreSQL connection and first migration.
- Add `.env.example` with placeholder names only.
- Configure CORS and production environment.
- Deploy web + API and test sign-in and database connectivity.

**Gate:** public URLs work; health check passes; API resolves authenticated user correctly.

## Phase 2 — Circle and authorization
- Circle creation; creator becomes sole Owner.
- Recipient profile.
- Invite/manage Family Members and Helpers.
- Shared permission matrix.
- Server-side guards for every Owner-only operation.
- Audit important administrative changes.
- Add direct API tests proving restricted roles cannot administer.

**Gate:** role matrix tests pass.

## Phase 3 — Medication and confirmation vertical slice
- Owner creates/edits/archives schedules.
- Persist dose instances in PostgreSQL.
- Implement explicit dose states.
- Assigned member confirms dose.
- Store actor and timestamp.
- Timeline reflects events.
- Archiving cancels future work but preserves history.

**Gate:** complete manual flow works on deployed app.

## Phase 4 — Background jobs and escalation
- Add Redis + BullMQ.
- Separate worker process.
- Reminder and escalation chain.
- Idempotent job handlers and deterministic IDs.
- Reconciler rebuilds missing queue jobs from PostgreSQL.
- Demo mode compresses timings.
- Simulator uses same confirmation services and is clearly labelled.

**Gate:** simulated reminder → unconfirmed → escalation works; confirmation stops later escalation; worker restart does not lose work or create duplicate actions.

## Phase 5 — Demo hardening
- Synthetic seed data only.
- Mobile responsive QA.
- Auth/authorization/privacy negative tests.
- Structured logs, correlation IDs, API and worker health.
- Verify production environment and secrets.
- Run end-to-end rehearsal using deployed URLs.
- Prepare reset/reseed instructions for demo.

**Gate:** all PRD first-demo acceptance criteria pass.

## Phase 6 — Real integrations / later scope
- Meta WhatsApp Cloud API.
- R2 private documents and signed URLs.
- FCM web push.
- Recipient-private notes/documents UI and grants if deferred.
- WhatsApp-only participants and owner-unavailable flow.
- Production retention/erasure and security review.

**Gate:** integration-specific tests and provider constraints verified.

## Antigravity operating prompt

Use this after adding the roadmap to `docs/`:

> Read `docs/PRD.md`, `docs/ARCHITECTURE.md` and `docs/IMPLEMENTATION_ROADMAP.md`.
> We are optimizing for a quick, reliable deployed demo. Start with Phase 0 only. Inspect the repository before changing anything. Preserve existing working code and the agreed stack. Do not implement future phases early. After the audit, provide the smallest safe Phase 1 plan, list deployment prerequisites and wait for approval. For every later phase, implement only that phase, run checks, report evidence and stop at its exit gate. Never claim a feature is deployed or verified without proof. Use synthetic data only and label simulated integrations clearly.
