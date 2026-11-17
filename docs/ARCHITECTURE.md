# Kinova — System Architecture

**Version:** 0.1  
**Status:** Proposed architecture; verification spikes required  
**Date:** 17 November 2026

> This document is a design baseline, not proof of implementation. Supabase RLS/pooler behavior, hosting, Redis limits and external provider constraints remain verification items.

## 1. Architecture principles

1. One codebase, three deployables: web, API and worker.
2. PostgreSQL is the source of truth for all durable application state.
3. Redis/BullMQ is queue plumbing only; losing Redis must not lose important data.
4. React never accesses application tables directly; all application data flows through Express.
5. Authorization is enforced in the backend and reinforced by database controls.
6. The simulator is a first-class demo path and must be labelled as simulated.
7. Keep the MVP small; do not introduce microservices or additional services without a demonstrated need.

## 2. Proposed stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React + Vite + TypeScript | Mobile-first web app |
| UI | Tailwind CSS + shadcn/ui | Styling and accessible components |
| Routing/server state | React Router + TanStack Query | Navigation and API state |
| Authentication | Supabase Auth | Full-member identity, sign-in, session refresh |
| Backend | Node.js + Express + TypeScript | API, token verification, authorization, webhooks |
| Validation | Zod | Shared request/response validation |
| Database | PostgreSQL (Supabase hosted) | Durable source of truth |
| Queue | Redis Cloud + BullMQ | Delayed jobs, retries and worker dispatch |
| Worker | Node.js process | Dose materialization, reminders, escalation, notifications, reconciliation |
| File storage | Cloudflare R2 | Private document bytes, signed URLs |
| WhatsApp | Meta WhatsApp Cloud API | Real outbound notifications and inbound actions |
| Push | Firebase Cloud Messaging | Optional P1 web push |
| Demo channel | WhatsApp simulator | Guaranteed local/demo notification and action flow |

Backend framework was not explicitly confirmed as a user-locked original choice; Express is the proposed/default backend in this architecture and should be confirmed before scaffolding if the existing repository already uses another framework.

## 3. High-level topology

```mermaid
flowchart LR
  subgraph Client
    WEB["React + Vite SPA"]
  end

  subgraph Supabase
    AUTH["Supabase Auth"]
    PG[("PostgreSQL<br/>source of truth")]
  end

  subgraph Backend
    API["Express API"]
    WRK["BullMQ Worker"]
  end

  REDIS[("Redis Cloud<br/>queues only")]
  R2[("Cloudflare R2<br/>private bucket")]
  WA["Meta WhatsApp Cloud API"]
  FCM["Firebase Cloud Messaging"]
  SIM["WhatsApp Simulator"]

  WEB -->|"sign-in / refresh"| AUTH
  WEB -->|"Bearer token"| API
  API -->|"verify token"| AUTH
  API --> PG
  API -->|"enqueue jobs"| REDIS
  WRK -->|"consume jobs"| REDIS
  WRK --> PG
  WRK --> WA
  WRK --> FCM
  WRK --> SIM
  API -->|"short-lived signed URLs"| R2
  WA -->|"webhooks"| API
  SIM -->|"simulated inbound actions"| API
```

## 4. Component responsibilities and boundaries

### 4.1 React web app
**Does**
- Sign in/out and refresh sessions using Supabase Auth.
- Render dashboard, circle, member, medication, task, timeline and confirmation screens.
- Call the typed Express API client for all application data.
- Use a capabilities endpoint to decide which controls to display.
- Provide a mobile-first, accessible dose confirmation flow.

**Must not**
- Read/write application tables directly through Supabase.
- Hold service-role keys or other server secrets.
- Make final authorization decisions.
- Treat hidden buttons or route guards as security controls.

### 4.2 Express API
**Does**
- Verify Supabase access tokens on every protected request.
- Map verified auth identity to application user and circle membership.
- Enforce role, assignment, circle and record-visibility permissions.
- Validate inputs with Zod.
- Execute application services and repository operations.
- Write audit records in the same transaction as the corresponding mutation where possible.
- Enqueue background work.
- Receive and validate Meta/simulator webhooks.
- Issue short-lived signed R2 URLs after authorization.

**Must not**
- Trust client-supplied role or circle IDs.
- Send scheduled notifications inline in request handlers.
- Expose private record metadata to unauthorized users.
- Use a frontend-held privileged database credential.

### 4.3 Worker
**Does**
- Materialize due dose records from schedules.
- Process reminder and escalation jobs.
- Send through notification adapters.
- Retry transient failures according to bounded policy.
- Reconcile database schedules/due work against queue state.
- Report health and queue/reconciler status.

**Must not**
- Mark a dose `TAKEN` or `SKIPPED`.
- Treat delivery/read receipts as completion.
- Be the only place where a schedule or dose exists.
- Send a stale notification after confirmation, cancellation or archival.

### 4.4 PostgreSQL
- Stores users, circles, memberships, invitations, schedules, doses, tasks, assignments, escalation configuration, notifications, timeline, audit, grants and ownership-transfer offers.
- Enforces key invariants and state transitions.
- Stores durable job intent/status where required for reconciliation.
- Is authoritative when Redis and PostgreSQL disagree.

### 4.5 Redis/BullMQ
- Stores delayed-job and retry execution state.
- Uses deterministic job IDs where useful.
- Must be configured with an eviction policy compatible with BullMQ.
- Queue loss is recoverable by rebuilding/re-enqueuing work from PostgreSQL.

### 4.6 R2
- Private bucket only.
- Objects are never publicly readable.
- Express authorizes the request and issues short-lived signed URLs.
- Do not expose object keys or record metadata to unauthorized users.

### 4.7 WhatsApp adapter and simulator
- Use a shared notification/action interface so real WhatsApp and simulator exercise the same domain logic.
- Simulator events are visibly labelled `SIMULATED`.
- Real inbound webhook requests require provider signature verification.
- Action tokens are signed, single-use, expiring, bound to member + dose/task and validated against sender phone.
- WhatsApp message delivery or read status is never a care confirmation.

## 5. Authentication and request lifecycle

```mermaid
sequenceDiagram
  participant Browser
  participant API as Express API
  participant Auth as Supabase Auth
  participant DB as PostgreSQL

  Browser->>API: Request + Bearer access token
  API->>Auth: Verify token / signing configuration
  Auth-->>API: Verified identity
  API->>DB: BEGIN transaction
  API->>DB: Resolve app user + membership + role
  API->>API: Authorize action and resource
  API->>DB: Read/write within transaction
  DB-->>API: Rows or policy denial
  API->>DB: Write audit record if required
  API->>DB: COMMIT
  API-->>Browser: Typed response
```

### Requirements
- Verify signature, expiry, issuer and audience according to the project's Supabase signing-key setup.
- Map the verified Supabase user ID to an application user row.
- Never trust role/circle claims supplied by the browser.
- Return denial responses that do not leak the existence of private/cross-circle records (404-style behavior where appropriate).
- Re-authenticate sensitive operations: ownership transfer, circle closure and account deletion.
- Apply rate limits to all endpoints, stricter for invites and one-time action-token consumption.

## 6. Authorization and privacy enforcement

Four proposed layers:

| Layer | Mechanism | Purpose |
|---|---|---|
| L1 Identity | Express verifies Supabase token and resolves application identity | Reject forged/expired/missing identity |
| L2 Policy | Shared `can(actor, action, resource)` permission model | Enforce role and assignment rules |
| L3 Row security | PostgreSQL RLS on circle-scoped and sensitive tables | Defense in depth against missed application filters |
| L4 Integrity | Constraints, indexes and triggers | Enforce ownership invariants, state machine and append-only history |

### 6.1 Single permission source
Store the role/action/resource permission matrix in `packages/shared` as data. Reuse it for:
- Express authorization guards.
- A capabilities endpoint for UI display only.
- Generated authorization-matrix tests.

### 6.2 Proposed database roles
- `kinova_api`: application API role; no superuser and no `BYPASSRLS`.
- `kinova_worker`: narrower worker role; can perform system transitions such as `REMINDED`, `UNCONFIRMED` and `CANCELLED`, but cannot write human-only confirmation states.
- Migration role: separate privileged credential used only during migrations/deployment.

### 6.3 RLS transaction context — mandatory spike
The proposal is to set the verified actor ID locally within each database transaction, then apply RLS policies using that context. This must be proven with the exact Supabase connection/pooler mode before finalizing schema and policies.

**Do not assume this works until tested.** If it cannot be made reliable, pause and redesign the database access model. A repository-layer fallback with mandatory actor + circle scoping is weaker defense in depth and must be recorded as a known gap, not silently treated as equivalent.

### 6.4 Supabase Data API exposure
Verify that application tables are not accessible through client-facing Supabase roles. Consider a custom schema not exposed through the Data API and revoke unnecessary client grants. The frontend should use Supabase Auth only.

### 6.5 Recipient-private records
- Privacy applies to sensitive notes and documents only.
- Operational medications, doses and tasks are not recipient-private.
- Only recipient identity can set/clear recipient-private status and grant/revoke access.
- Owner has no implicit bypass.
- No titles, counts, search hits, timeline entries or notification metadata may leak to unauthorized users.
- Log grants, revocations and accesses.

## 7. Domain and data ownership

PostgreSQL owns all durable state. The final ERD and constraints belong in `03B-database-design.md`.

Expected domain areas:
- Identity: `users`, phone bindings.
- Circles: `circles`, `memberships`, invitations, ownership transfer offers.
- Care: recipient profile, medication schedules, dose instances, tasks and assignments.
- Escalation: chains, steps and scheduled action intent.
- Communication: notification attempts, webhook events, action tokens.
- History: timeline events, audit entries, correction records.
- Privacy: sensitive notes, documents, consent/grant records.
- Operations: worker/reconciliation metadata.

### Important invariants
- Exactly one active Owner per active circle.
- Creator becomes Owner transactionally.
- No hard-delete of confirmation, timeline or audit history through application APIs.
- Medication/task removal means archive.
- Archiving cancels future unsent doses/jobs but preserves past records.
- A correction creates a new audited record; it does not overwrite original confirmation.
- Private records are filtered before aggregates, counts, search and timeline are produced.

## 8. Scheduling, escalation and reliability

### 8.1 Source of truth
- Schedule definitions and dose instances live in PostgreSQL.
- Redis/BullMQ stores execution jobs, not the only copy of future work.
- A reconciler periodically checks for missing/late jobs and safely re-enqueues them.

### 8.2 Job safety
- Deterministic IDs prevent duplicate jobs while the corresponding job exists; database uniqueness and idempotent handlers remain necessary.
- Every handler re-reads authoritative PostgreSQL state before sending.
- Before notification send, confirm dose is still eligible and not confirmed, cancelled or archived.
- Store notification attempts and outcomes.
- Treat uncertain external send results as `UNKNOWN`; do not blindly resend.
- Retry only bounded, classified transient errors.
- Test worker restart, Redis interruption and duplicate webhook delivery.

### 8.3 Dose state safety
The final transition graph must be defined in the database design. Minimum semantic rules:
- Reminder/elapsed time may produce `REMINDED` or `UNCONFIRMED`.
- Only an authorized human action can produce `TAKEN`, `SKIPPED` or `NEEDS_ASSISTANCE`.
- Worker/system actor cannot claim a human confirmed care.
- Confirmation cancels or invalidates pending escalation.
- Archival cancels future work but preserves past history.

### 8.4 Time
- Store timestamps in UTC.
- Store the circle/recipient IANA timezone for schedule interpretation.
- Define behavior for daylight-saving gaps and repeated local times.
- Demo mode may use compressed offsets but must use the same scheduler logic.

## 9. Proposed repository layout

```text
kinova/
  apps/
    web/                 # React + Vite SPA
    api/                 # Express API entrypoint
    worker/              # BullMQ worker entrypoint
  packages/
    shared/               # Zod schemas, permission matrix, state machine, constants
    core/                 # server-only DB access, services, adapters, audit
  db/
    migrations/           # ordered, forward-only SQL migrations
    seed/                 # deterministic synthetic demo data
  tests/
    integration/
    e2e/
  docs/
    PRD.md
    ARCHITECTURE.md
    03B-database-design.md
    03C-api-specification.md
    03D-integrations-and-jobs.md
  AGENTS.md
```

`apps/api` and `apps/worker` may both import `packages/core`. Keep shared abstractions limited and avoid premature modularization.

## 10. Phased build and deployment strategy

**Optimize for an early deployed vertical slice.** Do not build every subsystem locally and postpone deployment until the end. Deploy the web and API during Phase 1, then deploy the worker when scheduled jobs are introduced.

| Phase | Build focus | Deployable checkpoint | Gate before moving on |
|---|---|---|---|
| 0. Audit | Inspect repo, stack, env, hosting constraints | Existing app remains runnable | Audit and target choices approved |
| 1. Foundation | Web, API, health endpoint, Supabase Auth, Postgres | Public web URL + API URL | Sign-in, token verification and DB smoke test pass |
| 2. Circle + access | Circle, recipient, Owner, memberships, permissions, audit | Deployed authenticated dashboard | Direct API authorization tests pass |
| 3. Medication | Schedules, dose rows, state machine, assignment, confirmation, timeline | Deployed end-to-end manual care workflow | Dose confirmation and history tests pass |
| 4. Worker + demo channel | Redis, BullMQ, reconciler, simulator, escalation | Deployed reminder/escalation demo | Restart, duplicate-job and stop-after-confirmation tests pass |
| 5. Demo hardening | Synthetic seed, logs, mobile QA, privacy checks, rehearsal | Stable judge-ready deployment | Full demo acceptance checklist passes |
| 6. Real integrations | Meta WhatsApp, R2, FCM, optional future features | Integration-specific releases | Credentials, provider constraints and tests verified |

### Deployment order

1. **First deploy:** React frontend and Express API with `/health`; verify production build and CORS.
2. **Second deploy:** Supabase Auth + PostgreSQL migration; verify a real sign-in request reaches the API as the correct user.
3. **Third deploy:** circle and medication workflow; deploy after each vertical slice.
4. **Fourth deploy:** worker as a separate persistent process once BullMQ is introduced.
5. **Final demo deploy:** synthetic seed, simulator, environment audit, end-to-end rehearsal.

Keep preview deployments separate from production secrets. Never commit `.env` files or service-role credentials.

### Fast-demo scope

The first public demo should contain:
- Sign-in.
- One care circle with one Owner, at least one Family Member and one Helper.
- Owner-only medication schedule management.
- Durable dose records and assigned confirmation.
- Timeline showing actor and timestamp.
- Simulated reminder and escalation.
- A deployed web app, API and worker.

Defer real WhatsApp, FCM, R2 documents, WhatsApp-only identities and advanced analytics until the core demo is stable. A simulator must be visibly labelled and must use the same domain services as the real channel adapter.

### Hosting constraints

- Frontend: Cloudflare Pages is the proposed target.
- API: choose an HTTPS backend host that supports stable outbound connections and webhooks.
- Worker: must run persistently; a sleeping/free web service is not acceptable for escalation demos.
- PostgreSQL/Auth: Supabase is proposed; verify project pause, connection and auth limits.
- Redis: Redis Cloud is proposed; verify no-eviction setting and plan limits.
- Do not lock a provider until current terms and worker behavior are checked.

If no free host supports a persistent worker, use a paid/always-on worker or explicitly approve a single-container API+worker demo compromise. Do not silently omit the worker while claiming escalation is deployed.

## 11. MVP versus future

| Area | MVP | Future |
|---|---|---|
| Auth | Supabase Auth, Express verification | MFA, SSO |
| Authorization | Policy matrix, backend guards, RLS spike, DB constraints/tests | Time-boxed grants UI |
| Worker | One worker, durable DB state, reconciler | Horizontal scaling, dedicated queues |
| Notifications | In-app + simulator; real WhatsApp if available | FCM, email digests |
| Documents | Defer unless required; if enabled, private R2 + signed URLs | Malware scanning, key management |
| Observability | Structured logs, correlation IDs, health endpoint, queue status | Metrics, alerting, tracing |
| Privacy | Recipient-private notes/documents and access grants | More complete recipient UI |
| Membership | Owner, Family Member, Helper, Recipient | WhatsApp-only identities, successor claim |

## 12. Verification register

These are open checks, not established facts:

| ID | Verify | Why |
|---|---|---|
| V-1 | Supabase JWT verification method for the project's signing configuration | Identity layer |
| V-2 | Per-transaction local user context through selected Supabase pooler mode | RLS design |
| V-3 | Custom Postgres role without `BYPASSRLS` is available and usable | Least privilege |
| V-4 | Custom schema/Data API exposure and client grants | Prevent direct table access |
| V-5 | Redis Cloud no-eviction setting and free-tier limits | BullMQ reliability |
| V-6 | BullMQ idle polling/command cost | Free-tier viability |
| V-7 | Browser-visible Supabase anon key with no application-table grants | Client exposure |
| V-8 | Supabase free project pause and email limits | Demo reliability |
| V-9 | BullMQ custom job ID behavior after completion/removal | Duplicate-job handling |
| V-10 | Meta webhook signature, templates, messaging window and test-number constraints | WhatsApp integration |
| V-11 | R2 free-tier limits and signed URL behavior | Document storage |
| V-12 | Hosting supports persistent API and worker processes | Escalation reliability |

## 13. Required first technical spikes

Do these before building the full product:

1. **Inspect existing repository first.** Do not overwrite an existing app or replace its stack without checking files and scripts.
2. **Auth spike:** sign in with Supabase, call Express with access token, verify token and resolve app user.
3. **Database spike:** connect API using intended database role and run a migration.
4. **RLS spike:** in one transaction set actor context, then prove user A cannot read user B's circle and Owner cannot read recipient-private records without a grant. Repeat through the actual pooler/connection mode.
5. **Authorization test spike:** direct API calls by Family Member and Helper to Owner-only endpoints must fail.
6. **Worker spike:** enqueue a short demo job, restart worker, reconcile and prove one notification/action only.
7. **Simulator spike:** send simulated reminder and confirm via a signed one-time action token.

Do not proceed to broad feature implementation until the auth, database and RLS risks are understood.

## 14. Implementation rules

- TypeScript strict mode where practical.
- Zod validation at API boundaries.
- One typed API client in the frontend.
- Services contain business rules; repositories contain SQL.
- Every mutation checks actor + circle + resource permissions.
- Audit sensitive mutations in the same transaction where possible.
- No secrets in frontend or committed files.
- Use synthetic fixtures and deterministic seeds.
- Add tests for authorization denials, state transitions, idempotency, ownership invariants, privacy leakage and worker recovery.
- Keep docs and implementation status synchronized.
- Never label a feature implemented/verified without repository or test evidence.
