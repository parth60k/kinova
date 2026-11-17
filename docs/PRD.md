# Kinova — Product Requirements Document (PRD)

**Version:** 0.1  
**Status:** Working baseline for implementation  
**Date:** 17 November 2026  
**Product principle:** Confirmed care replaces assumed care.

> This is an implementation-ready working PRD assembled from the project decisions and revised requirements available so far. It is not evidence that any feature has been implemented. All capabilities begin as **Planned** until verified in the repository.

## 1. Product overview

Kinova is a WhatsApp-first family care coordination platform for families supporting an ageing parent or another care recipient, especially during post-hospital recovery and everyday care.

It helps a family coordinate medication confirmations, care tasks, reminders, escalation and shared activity history. The central problem is not a lack of reminders; it is the lack of reliable confirmation that someone has taken responsibility and completed the care action.

Kinova is a coordination tool. It does **not** diagnose, prescribe, recommend treatment, or replace professional medical advice.

## 2. Problem statement

Care responsibilities are often coordinated informally through calls and family WhatsApp groups. This creates uncertainty:
- Family members may assume somebody else has handled a dose or task.
- A reminder being sent does not prove that it was seen or acted on.
- The family may not know whether an item was completed, skipped, or simply left unconfirmed.
- Helpers and family members may have different responsibilities, but unclear permissions.
- Important changes and confirmations can be buried in chat history.

Kinova makes responsibility explicit and records confirmations without pretending that an unconfirmed action has happened.

## 3. Product goals

1. Make care responsibilities visible and assigned to a specific person.
2. Record dose and task outcomes with actor and timestamp.
3. Distinguish **TAKEN**, **SKIPPED**, **UNCONFIRMED**, and **NEEDS_ASSISTANCE**; never infer a result from silence.
4. Escalate unconfirmed items to the configured next responsible person.
5. Give the Circle Owner administrative control while keeping other accounts appropriately restricted.
6. Preserve an auditable history; archive operational items rather than deleting history.
7. Support a reliable demo through a simulator even if real WhatsApp integration is unavailable.

## 4. Non-goals and safety boundaries

- No diagnosis, treatment advice, prescription changes, or medical recommendations.
- No automatic marking of a dose as TAKEN or SKIPPED based on message delivery, message read status, elapsed time, or silence.
- WhatsApp delivery is not proof of reading or completion.
- No real patient data in development or hackathon demos; use synthetic demo data.
- Do not claim regulatory or healthcare compliance without a separate, verified assessment.
- No AI-generated medical decisions.
- Adaption Labs is optional for offline synthetic data or test-case generation only; it is not a runtime dependency.

## 5. Users and roles

Each care circle has one care recipient and exactly one active Circle Owner.

| Role | Purpose | Core access |
|---|---|---|
| `OWNER` | Primary Admin / Circle Owner | Manages circle, members, schedules, tasks, assignments, settings and escalation; sees operational dashboard subject to recipient privacy |
| `FAMILY_MEMBER` | Family participant | Sees general information and own/approved assignments; can confirm assigned items |
| `HELPER` | Helper or nurse | Sees only assigned doses/tasks and the minimum medication information needed to perform them |
| `RECIPIENT` | Person receiving care | Sees own care information; controls privacy and consent for private notes/documents when using a linked identity |
| `WHATSAPP_ONLY` | Restricted participant identity type, P1 | No web session; can only confirm their own assigned doses/tasks through secure WhatsApp action tokens |

`WHATSAPP_ONLY` is an identity/member type, not an additional circle role with administrative privileges.

### 5.1 Owner invariants

- Every circle has exactly one active Owner.
- The circle creator becomes Owner in the same transaction as circle creation.
- Only the Owner can invite/remove members, manage roles/permissions, create/edit/archive medication schedules and tasks, configure reminders/escalations, and change circle settings.
- Exactly one pending ownership-transfer offer may exist per circle.
- Owner transfer requires re-authentication and acceptance by an active Family Member with a full account; default offer expiry is 72 hours.
- Owner cannot leave, demote themselves, remove themselves, or delete their account while owning a circle with other active members. They must transfer ownership or close the circle.
- If the Owner is the sole member, account deletion closes the circle.
- Owner account deletion is performed server-side; historical actor labels become “Former member”.
- If the Owner is disabled/removed outside the app, the circle enters a locked administrative state. Existing reminders/escalations continue; administrative changes are blocked. Successor claim is P1.

## 6. Core user journeys

### 6.1 Owner creates and configures a circle
1. Owner signs in.
2. Owner creates a circle and adds the care recipient profile.
3. Owner invites family members/helpers.
4. Owner assigns roles and permissions.
5. Owner creates medication schedules and care tasks.
6. Owner assigns a responsible person and, where relevant, an escalation chain.
7. Owner configures reminder timings and notification channels.

### 6.2 Assigned member confirms a dose
1. The assigned member receives an in-app or WhatsApp reminder.
2. The member opens the confirmation action.
3. The member confirms TAKEN, SKIPPED, or NEEDS_ASSISTANCE as appropriate.
4. The backend validates identity, assignment, circle membership, token validity and allowed state transition.
5. The system records the outcome, actor and timestamp and updates the timeline.
6. Any pending escalation for that dose is cancelled or rendered obsolete.

### 6.3 Unconfirmed item escalates
1. A reminder is scheduled and delivered or attempted.
2. The item remains unconfirmed.
3. The worker processes the configured escalation steps.
4. The next responsible person receives a generic notification.
5. The system records attempts and outcomes.
6. It never marks the item TAKEN or SKIPPED automatically.

### 6.4 Restricted member attempts administration
1. A Family Member or Helper attempts an Owner-only action, including by directly calling the API.
2. The backend denies the request.
3. No protected data is changed.
4. The denial is logged where appropriate.
5. Hiding a button in the frontend is not considered authorization.

### 6.5 Recipient-private record
1. Recipient creates or marks an eligible sensitive note/document as recipient-private.
2. Only the recipient and explicitly granted people can read it.
3. Owner dashboards, timeline, search, notifications and counts reveal no title, count, or existence of private records to unauthorized viewers.
4. Grants, revocations and accesses are audit-logged and visible to the recipient.

## 7. Functional requirements

Priority definitions: **P0** = core MVP requirement; **P1** = important follow-up; **P2** = later enhancement.

### 7.1 Authentication and identity
- **P0:** Full members register/sign in through Supabase Auth using email/password.
- **P0:** React uses Supabase client only for sign-in, sign-out and session refresh.
- **P0:** Express verifies the access token on every API request and maps the verified user ID to the application user and circle membership.
- **P0:** Frontend claims about role/circle are never trusted.
- **P0:** Frontend has no direct access to application tables; all application data goes through Express.
- **P0:** WhatsApp participants require a verified phone binding.
- **P0:** WhatsApp action tokens are signed, single-use, expiring, bound to one member and one dose/task; sender phone and webhook signature must validate.
- **P1:** WhatsApp-only restricted participants without a web session.
- **P1:** Supabase built-in email verification/password reset, subject to free-tier verification.
- **P2:** MFA.

### 7.2 Circle and membership
- **P0:** Create circle; creator becomes Owner transactionally.
- **P0:** Owner-only invitations, member removal, role changes and permission grants.
- **P0:** Removal ends access immediately.
- **P0:** Before removing a member with assignments or escalation duties, Owner must reassign them.
- **P0:** Owner cannot remove/leave/demote themselves without transfer/closure.
- **P0:** Ownership transfer is re-authenticated, accepted, transactional, expiring and audited.
- **P1:** Circle closure, with re-authentication, audit record, cancellation of future doses/jobs and retention of history.
- **P1:** Owner-unavailable locked mode and successor claim.

### 7.3 Medication schedules and dose tracking
- **P0:** Owner creates, edits and archives medication schedules.
- **P0:** Schedule data supports medication label/details, schedule timing/timezone, assigned caregiver and active/inactive status. The detailed schema is to be finalized in the database design.
- **P0:** Doses are durable database records, not Redis-only jobs.
- **P0:** Dose states distinguish at minimum `SCHEDULED`, `REMINDED`, `UNCONFIRMED`, `TAKEN`, `SKIPPED`, `NEEDS_ASSISTANCE`, `CANCELLED` (final state machine to be specified in technical design).
- **P0:** Confirmation is accepted only from the assignee, active escalation target, or Owner. Owner confirmation on behalf of another person is explicitly flagged.
- **P0:** Recipient self-confirmation is P1.
- **P0:** No automated transition to TAKEN or SKIPPED.
- **P0:** Archiving a schedule cancels future unsent doses/jobs while preserving past doses, confirmations, timeline and audit records.
- **P0:** Corrections to historical confirmations create an audited correction record; they do not overwrite the original confirmation.

### 7.4 Care tasks
- **P1:** Owner creates, edits, assigns and archives tasks.
- **P1:** Assignees can complete their own assigned tasks.
- **P1:** Tasks reuse the reminder/escalation engine where appropriate.
- **P1:** Archive cancels future unsent jobs but preserves history.

### 7.5 Reminders and escalation
- **P0:** Owner configures reminder schedule, escalation chain and offsets.
- **P0:** Final escalation step defaults to Owner unless explicitly configured otherwise.
- **P0:** Example demo flow: 8:00 reminder, 8:15 check, 8:30 backup escalation, 9:00 Owner notification. These are example defaults, not hard-coded medical guidance.
- **P0:** Demo mode may compress intervals to seconds.
- **P0:** PostgreSQL is the source of truth; Redis/BullMQ is queue plumbing only.
- **P0:** Deterministic job IDs, idempotent handlers, retry handling and a periodic reconciler prevent missing scheduled work.
- **P0:** A separate worker process handles delayed jobs and notification sending.
- **P0:** Confirmation/archival must prevent stale pending jobs from sending further alerts.
- **P0:** Timezone and daylight-saving behavior must be explicitly handled.
- **P0:** Ambiguous external-send outcomes must not be blindly resent; record the attempt as unknown and use in-app fallback where appropriate.

### 7.6 Notifications and WhatsApp
- **P0:** In-app notifications and timeline are database-backed.
- **P0:** WhatsApp adapter supports Meta Cloud API or a clearly labelled simulator.
- **P0:** Simulator is guaranteed for demos and exercises the same application action flow as the real adapter.
- **P0:** Notification content is generic and avoids sensitive medical details.
- **P0:** WhatsApp delivery/read status is not interpreted as care completion.
- **P0:** Webhook signature verification, idempotency and replay protection.
- **P1:** FCM web push.
- **P1:** Real WhatsApp integration subject to Meta test-number, template and messaging-window constraints.

### 7.7 Sensitive notes and documents
- **P0:** Recipient-private applies only to sensitive notes and document records; medication schedules, doses and tasks are operational and cannot be recipient-private.
- **P0:** Only recipient identity can set/clear private flag and grant/revoke access to recipient-private records.
- **P0:** Owner has no implicit access to recipient-private records.
- **P0:** No metadata leakage through dashboards, timeline, notifications, search or counts.
- **P0:** Every grant, revocation and private-record access is audit-logged and visible to recipient.
- **P1:** Cloudflare R2 private bucket and short-lived signed URLs for documents.
- **P1:** Recipient privacy controls UI.
- **P1:** Malware scanning is future work.

### 7.8 Audit, timeline and retention
- **P0:** Audit log records administrative changes, role/permission changes, escalation/settings changes, private-record access/grants/revocations and important confirmation events.
- **P0:** Confirmations, timeline events and audit rows cannot be hard-deleted through the application.
- **P0:** Historical actor is displayed as “Former member” after account deletion.
- **P0:** Owner corrections are append-only correction records.
- **Production requirement:** Define and validate a retention and erasure policy before real-world deployment. Keeping history is not permission to retain personal data indefinitely.

## 8. Permission summary

| Action | Owner | Family Member | Helper | Recipient |
|---|---|---|---|---|
| Manage circle/members/roles | Yes | No | No | No |
| Create/edit/archive medication schedules | Yes | No | No | No |
| Read medication details | All operational data | If approved | Assigned only | Own care |
| Confirm dose | Any, flagged on-behalf if not assignee | Assigned | Assigned | Own dose (P1) |
| Create/assign/archive tasks | Yes | No | No | No |
| Complete task | Any on behalf, audited | Assigned | Assigned | Own task |
| Create GENERAL update | Yes | P1 create-only | P1 create-only | No |
| Read recipient-private record | Only if recipient grants | Only if granted | Only if granted | Own |
| Manage own private-record grants | No | No | No | Yes |
| Read circle audit | Yes, excluding private contents | Own actions | No | Own private-record access |

All permissions are enforced server-side. The UI capability endpoint is only for display/usability.

## 9. Non-functional requirements

### Reliability
- PostgreSQL is the durable source of truth.
- Redis loss must not destroy doses, confirmations or schedules.
- Worker restart/reconciliation must recover pending work.
- Job handlers must be idempotent.
- Prevent duplicate and stale notifications where technically possible; document ambiguity from external providers.

### Security and privacy
- Backend authorization for every action and resource.
- Circle scoping and record-level authorization.
- RLS on circle-scoped tables and stricter policies on sensitive records, subject to an early technical spike.
- No service-role/admin secret in frontend.
- Private R2 bucket and expiring signed URLs.
- Webhook signature verification, rate limits, input validation and secure session handling.
- No private-record metadata leakage.
- Audit security-sensitive actions.

### Usability
- Mobile-first responsive UI.
- Dose confirmation is the highest-priority interaction.
- Clear status language; never imply that a reminder equals confirmation.
- Simple, accessible recipient view.
- Clear distinction between real WhatsApp delivery and simulator events.

### Observability
- Structured logs with correlation IDs.
- Health endpoint.
- Worker, queue and reconciler status visible during demo.

## 10. Phased implementation plan — fast demo-first delivery

**Delivery rule:** deploy a thin working slice early, then expand it. Do not wait until every integration is complete before deploying. Every phase ends with a working, testable checkpoint.

### Phase 0 — Repository audit and deployment decision
**Goal:** understand what exists and remove uncertainty before changing code.

- Inspect repository, package manager, scripts, current UI/API and existing integrations.
- Confirm the actual stack and preserve working code.
- Identify environment variables and secrets required.
- Select deployment targets based on current availability and whether the worker can stay alive.
- Create `.env.example`, document local setup and add a health-check endpoint plan.
- Record architecture gaps and blockers.

**Exit criteria:** repository audit accepted; no destructive rewrite; deployment target and environment-variable list agreed.

### Phase 1 — Deployable foundation
**Goal:** get a real URL online as early as possible.

- Set up/retain React + Vite + TypeScript frontend.
- Set up API entrypoint and `/health` endpoint.
- Connect Supabase Auth and verify access tokens in the API.
- Connect PostgreSQL and apply the first migration.
- Configure CORS, environment variables and production build.
- Deploy the web app and API with a basic landing/sign-in screen.
- Add a smoke test against the deployed health endpoint.

**Exit criteria:** frontend and API are deployed; sign-in works; API can identify the signed-in user; database connectivity is verified. This is the first public deployment checkpoint.

### Phase 2 — Circle, roles and owner controls
**Goal:** establish the product's account hierarchy before care data is added.

- Create circle and recipient profile.
- Creator becomes the only `OWNER` transactionally.
- Add Family Member and Helper invitations/membership.
- Implement server-side authorization for owner-only operations.
- Add role/permission matrix and audit events.
- Add basic dashboard and member management.

**Exit criteria:** Owner can create/manage a circle; restricted users cannot perform owner-only actions through direct API calls; tests cover the role matrix.

### Phase 3 — Medication workflow and confirmation
**Goal:** deliver the central Kinova value.

- Owner creates/edits/archives a medication schedule.
- Materialize due doses as durable PostgreSQL records.
- Implement dose state machine and assignment.
- Build mobile-first dose confirmation screen.
- Record actor, timestamp and timeline event.
- Ensure unconfirmed is distinct from taken/skipped.
- Archive preserves historical confirmations and cancels future work.

**Exit criteria:** a member can confirm an assigned dose; the timeline shows who confirmed and when; no system process can mark a dose taken/skipped.

### Phase 4 — Reminders, escalation and simulator
**Goal:** demonstrate that unconfirmed care gets surfaced reliably.

- Add Redis + BullMQ worker as a separate process.
- Implement reminders and configurable escalation chain.
- Add idempotency, retry handling and PostgreSQL-backed reconciliation.
- Add demo mode with compressed reminder intervals.
- Implement simulator adapter using the same action/confirmation services.
- Test worker restart, duplicate jobs and confirmation-before-escalation.

**Exit criteria:** demo can create a dose, send simulated reminder, leave it unconfirmed, escalate to the next person, and stop escalation after confirmation.

### Phase 5 — Demo hardening and production deployment
**Goal:** make the deployed demo stable and judge-ready.

- Deploy worker as an always-on process/service; verify it does not sleep.
- Configure production environment variables and secrets.
- Add database migrations/seed script with synthetic data only.
- Add structured logs, correlation IDs, health checks and worker status.
- Test mobile layout, role restrictions, privacy boundaries and failure recovery.
- Run end-to-end demo rehearsal using the deployed URLs.
- Add a clear simulated-channel label wherever real WhatsApp is not connected.

**Exit criteria:** deployed end-to-end demo passes the acceptance checklist; restart/reconciliation test passes; no real patient data or secrets are exposed.

### Phase 6 — External integrations and post-demo features
**Goal:** connect real channels after the core workflow is stable.

- Meta WhatsApp Cloud API, subject to credentials, test-number and template constraints.
- Cloudflare R2 private documents and signed URLs.
- Firebase Cloud Messaging web push.
- Recipient-private notes/documents and privacy controls if not already completed.
- WhatsApp-only participants, owner-unavailable safe mode and successor claim.
- Retention/erasure policy and production security review before real-world use.

**Exit criteria:** each integration has independent tests, failure handling and documented operational constraints.

### Fast-track scope for the first deployed demo

**Must ship first:** sign-in, one circle, Owner + restricted roles, medication schedule, durable dose, confirmation, timeline, simulated reminder/escalation, deployed web/API/worker.

**Can wait until after the first demo deployment:** real WhatsApp, FCM, R2 documents, advanced recipient privacy UI, WhatsApp-only identities, MFA, analytics and advanced observability.

Do not fake an integration. If a channel is simulated, label it clearly and demonstrate the real underlying confirmation/escalation workflow.

## 11. Acceptance criteria for the first usable demo

1. Owner can sign in and create a care circle.
2. Creator is the circle's only Owner.
3. Owner can add at least one Family Member and one Helper.
4. Restricted roles cannot call Owner-only APIs successfully, even by direct request.
5. Owner can create a medication schedule and assign a caregiver.
6. A durable dose record is created for a due occurrence.
7. Assigned caregiver can confirm it; actor and timestamp are visible.
8. A dose left unconfirmed remains unconfirmed and escalates in demo mode.
9. Confirming a dose stops later escalation.
10. Simulator clearly identifies itself as simulated and exercises the same action path.
11. Archiving a schedule preserves past history and cancels future pending work.
12. No notification or delivery receipt silently changes a dose to TAKEN.
13. Synthetic data only; no real patient information.

## 12. Open decisions and verification register

Do not silently assume these are verified:
- Supabase access-token verification method for the project's signing-key configuration.
- RLS transaction context through the selected Supabase pooler mode.
- Ability to use a custom Postgres role without `BYPASSRLS`.
- Custom schema exposure and grants for client-facing Supabase roles.
- Supabase free-tier inactivity pause and email limits.
- Redis Cloud no-eviction configuration, limits and BullMQ polling cost.
- BullMQ custom job ID behavior after job completion/removal.
- Meta WhatsApp webhook signatures, templates, messaging window and test-number limits.
- Cloudflare R2 free-tier limits and signed URL behavior.
- Hosting provider can keep API and worker processes alive.

## 13. Implementation status policy

Use only these statuses: `Planned` → `In progress` → `Implemented` → `Verified`.

- **Implemented** requires repository evidence/merged code.
- **Verified** requires a passing test or documented manual verification.
- Planning documents alone do not count as implementation.
