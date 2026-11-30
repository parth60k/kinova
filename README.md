# Kinova

**Confirmed care replaces assumed care.**

Kinova is a shared care-coordination platform designed to help families, caregivers, and helpers manage the everyday responsibilities of caring for ageing parents.

It brings care circles, medication schedules, assigned tasks, caregiver confirmations, activity history, and family coordination into one shared workspace.

Instead of relying on scattered WhatsApp conversations, phone calls, and memory, Kinova gives everyone involved a clearer view of what needs to happen, who is responsible, and what has actually been completed.

<p align="center">
  <a href="https://kinovaa.xyz">Live Application</a> ·
  <a href="https://github.com/parth60k/kinova">GitHub Repository</a> ·
  <a href="https://kinovaa.xyz">Project Website</a>
</p>

---

## Table of Contents

- [Overview](#overview)
- [The Problem](#the-problem)
- [Core Capabilities](#core-capabilities)
- [User Roles and Permissions](#user-roles-and-permissions)
- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [Repository Structure](#repository-structure)
- [Application Workflows](#application-workflows)
- [Security and Data Integrity](#security-and-data-integrity)
- [Database and Migrations](#database-and-migrations)
- [Getting Started](#getting-started)
- [Environment Configuration](#environment-configuration)
- [Development Commands](#development-commands)
- [Testing and Quality Assurance](#testing-and-quality-assurance)
- [Deployment](#deployment)
- [Project Scope](#project-scope)
- [Contributing](#contributing)
- [Team](#team)
- [License](#license)

---

## Overview

Eldercare is rarely handled by one person. It involves family members, local helpers, attendants, and the elderly person themselves.

However, coordination between these people often happens through disconnected communication channels.

Kinova introduces the concept of a **Care Circle**: a shared environment in which every participant has a defined role and responsibilities.

A family can create a care circle, invite members, assign care activities, maintain medication schedules, and track confirmations through a centralized dashboard.

### Design Principles

- **Accountability over assumptions:** A reminder being sent does not mean a task was completed.
- **Explicit responsibility:** Every assigned activity has an identifiable owner.
- **Privacy by design:** Access to care information follows role-based authorization and explicit permissions.
- **Reliable history:** Important care events and confirmations remain traceable.
- **Simple interactions:** Caregivers should be able to complete everyday actions without navigating complicated workflows.

## The Problem

Families caring for ageing parents frequently encounter:

- Medication schedules spread across prescriptions and conversations.
- Unclear responsibility between family members and helpers.
- No reliable confirmation that assigned activities were completed.
- Missed tasks that are discovered too late.
- Fragmented communication between family members living in different locations.
- Limited visibility into the overall care history.

Kinova addresses this coordination gap by bringing people, responsibilities, and care activities into one system.

---

## Core Capabilities

### 1. Care Circle Management

Create and manage a dedicated care environment for an elderly family member.

- Create a care circle.
- Maintain recipient information and care-related metadata.
- Invite family members and helpers.
- Manage active and closed circles.
- Switch between available care circles.
- View circle members and their assigned roles.
- Manage pending invitations.
- Accept or decline invitations through public invitation links.

### 2. Role-Based Access Control

Kinova uses distinct membership roles rather than treating every participant as an administrator.

- Owner-controlled circle administration.
- Role-specific capabilities.
- Backend-enforced authorization.
- Controlled member management and removal.
- Permission-aware frontend interfaces.
- Explicit restrictions on privileged operations.

### 3. Medication Management

Centralize medication schedules and caregiver confirmations.

- Create and manage medication schedules.
- Configure medication timings and instructions.
- Assign schedules to responsible caregivers.
- View relevant medication schedules.
- Track scheduled dose instances.
- Record taken and skipped confirmations.
- Maintain historical medication activity.
- Restrict access to medication information according to authorization rules.

Medication schedules and their historical records are handled separately so that archiving a schedule does not erase previous confirmations.

### 4. Care Task Management

Organize daily responsibilities into actionable tasks.

Examples include:

- Physiotherapy sessions.
- Doctor appointments.
- Daily walks.
- Meal assistance.
- General recovery activities.

Capabilities include:

- Owner-controlled task creation and assignment.
- Task status tracking.
- Assigned caregiver visibility.
- Completion and activity records.
- Task history and archival.
- Dashboard-level visibility into care activities.

### 5. Invitations and Member Management

Kinova includes a dedicated invitation and membership workflow.

- Generate and manage member invitations.
- Validate invitation tokens.
- Preview invitation details.
- Accept or decline invitations.
- Revoke pending invitations.
- Change eligible member roles.
- Remove members from a circle.
- Maintain consistent membership state across the application.

### 6. Circle Ownership Transfer

Ownership is treated as a protected administrative responsibility.

The ownership transfer workflow includes:

- Owner-initiated transfer requests.
- Eligibility validation for proposed owners.
- Re-authentication before initiating a transfer.
- Time-limited transfer offers (72-hour default).
- Acceptance and rejection workflows.
- Cancellation of pending transfers.
- Transaction-safe ownership reassignment.
- Prevention of unauthorized ownership changes.

The system maintains the invariant that an active care circle has exactly one active Owner.

### 7. Care Activity and Timeline

Provide a chronological view of relevant care activities.

The timeline brings together activity from different parts of the application, helping family members understand what has happened and what requires attention.

### 8. WhatsApp-Oriented Care Coordination

Kinova's product workflow is designed around reducing the friction of caregiver communication.

The intended coordination flows include:

- WhatsApp-based invitations and updates.
- Daily care summaries.
- Task response workflows.
- DONE, SKIP, and HELP interactions.
- Caregiver proof submissions.
- Escalation when an assigned activity remains unconfirmed.

### 9. Additional Product Prototypes

The broader product exploration also includes:

- Emergency check-in and SOS workflows.
- Weekly family summaries.
- Doctor-facing exports.
- Voice-note storage.
- Post-discharge recovery checklists.

These are distinguished from the core implemented application rather than being presented as universally production-ready integrations.

---

## User Roles and Permissions

Kinova uses four primary application roles.

| Role | Responsibility |
|---|---|
| `OWNER` | Manages the circle, members, medications, tasks, and administrative settings. |
| `FAMILY_MEMBER` | Participates in family coordination with permissions granted by the circle. |
| `HELPER` | Performs assigned care activities and accesses information required for those responsibilities. |
| `RECIPIENT` | Represents the person receiving care. |

An additional membership type, `WHATSAPP_ONLY`, supports the product's messaging-oriented participation model.

### Authorization Model

Authorization is not based exclusively on hiding or displaying frontend controls.

The backend independently verifies:

1. Authenticated user identity.
2. Active circle membership.
3. Membership role.
4. Resource ownership and assignment.
5. Operation-specific permissions.
6. Relevant privacy grants.

This ensures that restricted operations cannot be performed simply by manually calling an API endpoint.

---

## System Architecture

Kinova follows a TypeScript monorepo architecture with independently deployable frontend and backend applications and a shared package for application contracts.

### High-Level Architecture

```mermaid
flowchart TB
    U[Family Members and Caregivers]

    subgraph FRONTEND["Frontend Application"]
        WEB["React 19 + Vite"]
        AUTH["Supabase Auth Client"]
        API_CLIENT["Typed API Client"]
        STATE["Authentication and Circle Context"]
    end

    subgraph BACKEND["Backend Application"]
        EXPRESS["Express 5 API"]
        MIDDLEWARE["Authentication Middleware"]
        SERVICES["Business Logic and Services"]
        VALIDATION["Request and Environment Validation"]
    end

    subgraph DATA["Data Layer"]
        PG[("Supabase PostgreSQL")]
        MIGRATIONS["SQL Migrations"]
    end

    SHARED["Shared TypeScript Contracts"]

    U --> WEB
    WEB --> AUTH
    WEB --> API_CLIENT
    WEB --> STATE
    API_CLIENT --> EXPRESS
    EXPRESS --> MIDDLEWARE
    MIDDLEWARE --> SERVICES
    SERVICES --> VALIDATION
    SERVICES --> PG
    MIGRATIONS --> PG
    SHARED -.-> WEB
    SHARED -.-> EXPRESS
```

### Architectural Responsibilities

**Frontend**

- Renders the user interface.
- Handles authentication sessions.
- Maintains active care-circle context.
- Communicates with the backend through a typed API client.
- Displays permission-aware application workflows.

**Backend**

- Verifies Supabase authentication tokens.
- Resolves internal application users.
- Enforces membership and role authorization.
- Validates incoming requests.
- Executes business operations.
- Handles database transactions.
- Protects sensitive operations.

**Database**

- Stores application users and care circles.
- Maintains membership and role information.
- Stores medication schedules and dose records.
- Maintains task and activity records.
- Enforces data integrity through constraints and migrations.

**Shared Package**

- Provides reusable TypeScript contracts.
- Keeps frontend and backend API types consistent.
- Reduces duplicated definitions across workspaces.

---

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 |
| Build tooling | Vite |
| Language | TypeScript |
| Backend runtime | Node.js |
| Backend framework | Express 5 |
| Database | PostgreSQL |
| Database platform | Supabase |
| Authentication | Supabase Auth |
| Database access | `pg` / PostgreSQL connection pool |
| Environment validation | Zod |
| Shared contracts | TypeScript workspace package |
| Package management | npm Workspaces |
| Frontend deployment | Vercel |
| Backend deployment | Render |
| Version control | Git and GitHub |

---

## Repository Structure

The project is organized as a monorepo.

```text
kinova/
│
├── apps/
│   │
│   ├── web/
│   │   ├── public/
│   │   │   └── _redirects
│   │   │
│   │   ├── src/
│   │   │   ├── components/
│   │   │   ├── contexts/
│   │   │   │   ├── AuthContext.tsx
│   │   │   │   └── CircleContext.tsx
│   │   │   │
│   │   │   ├── lib/
│   │   │   │   ├── api.ts
│   │   │   │   └── supabase.ts
│   │   │   │
│   │   │   ├── pages/
│   │   │   │   ├── AuthPage.tsx
│   │   │   │   ├── Dashboard.tsx
│   │   │   │   ├── MembersPage.tsx
│   │   │   │   ├── InvitationsPage.tsx
│   │   │   │   ├── InvitePage.tsx
│   │   │   │   ├── MedicinesPage.tsx
│   │   │   │   └── TasksPage.tsx
│   │   │   │
│   │   │   └── App.tsx
│   │   │
│   │   ├── package.json
│   │   └── tsconfig.json
│   │
│   └── api/
│       ├── src/
│       │   ├── config.ts
│       │   ├── index.ts
│       │   ├── db/
│       │   │   └── client.ts
│       │   ├── middleware/
│       │   │   └── auth.ts
│       │   ├── routes/
│       │   └── services/
│       │
│       ├── package.json
│       └── tsconfig.json
│
├── packages/
│   └── shared/
│       └── src/
│           └── index.ts
│
├── db/
│   ├── migrations/
│   └── migrate.ts
│
├── tests/
│
├── docs/
│
├── render.yaml
├── package.json
├── package-lock.json
└── .env.example
```

*This is a representative structure; consult the repository for the complete current file listing.*

---

## Application Workflows

### Authentication

1. User signs in through Supabase Auth.
2. Supabase provides an authenticated session.
3. The frontend obtains the access token.
4. API requests include the token in the Authorization header.
5. Express middleware verifies the token.
6. The application resolves the corresponding internal user.
7. Protected operations continue through the authorization layer.

### Care Circle Creation

1. An authenticated user creates a care circle.
2. The backend creates the circle and establishes its initial Owner.
3. Membership information is persisted.
4. The frontend refreshes its circle context.
5. The new circle becomes available for application workflows.

### Member Invitation

1. The Owner initiates an invitation.
2. The backend validates the requested membership and role.
3. An invitation is generated.
4. The recipient opens the invitation link.
5. The backend validates the invitation token.
6. The recipient accepts or declines.
7. Membership state is updated.

### Ownership Transfer

1. The current Owner selects an eligible Family Member.
2. The Owner completes re-authentication.
3. The backend creates a time-limited transfer offer.
4. The proposed Owner receives the offer.
5. The proposed Owner accepts or declines.
6. Acceptance performs the ownership transition transactionally.
7. Membership state and relevant activity records are refreshed.

---

## Security and Data Integrity

Security is treated as a backend responsibility rather than a frontend feature.

### Authentication

- Supabase-managed authentication.
- Server-side JWT verification.
- Protected API routes.
- Authenticated application-user resolution.

### Authorization

- Role-based access control.
- Circle-scoped resource access.
- Assignment-aware helper permissions.
- Server-side validation of privileged operations.
- Protection against insecure direct object references (IDOR).

### Medication Privacy

Medication information requires particular care because it can contain sensitive health-related details.

Kinova's medication authorization safeguards include:

- Strict caregiver assignment checks.
- Restricted access to unassigned medication schedules.
- Explicit restrictions on unauthorized dose confirmations.
- Reduced exposure of clinical details in audit logs.
- Separation of authentication identity and application-level permissions.

### Ownership Integrity

- Exactly one active Owner per circle.
- Re-authentication for ownership transfer.
- Time-limited transfer offers.
- Eligibility validation.
- Transactional ownership changes.
- Protection against unauthorized Owner removal or demotion.

### Audit and Historical Integrity

- Security-sensitive operations are recorded.
- Medication and task archival preserves historical records.
- Historical confirmations are not treated as disposable application state.
- Audit information avoids unnecessary exposure of sensitive clinical data.

---

## Database and Migrations

Kinova uses PostgreSQL as its persistent application database.

Database schema changes are managed through versioned SQL migrations.

The migration runner tracks executed migrations and applies database changes in a controlled manner.

### Migration Responsibilities

- Initial application schema.
- User and circle relationships.
- Membership and role constraints.
- Medication and task persistence.
- Ownership integrity.
- Permission and privacy enforcement.
- Historical data preservation.

Migration files are maintained in:

```text
db/
├── migrations/
└── migrate.ts
```

Migrations should be reviewed before being applied to production.

Never commit production credentials or execute unreviewed schema changes against a production database.

---

## Getting Started

### Prerequisites

Make sure you have:

- Node.js 20 or later.
- npm.
- Git.
- A Supabase project.
- Access to the Kinova repository.

### 1. Clone the Repository

```bash
git clone https://github.com/parth60k/kinova.git

cd kinova
```

### 2. Install Dependencies

```bash
npm install
```

The project uses npm workspaces to manage the frontend, backend, and shared package.

### 3. Configure Environment Variables

Copy the example environment configuration:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Populate the required values using your own Supabase project credentials.

### 4. Configure Supabase

Set up your Supabase project and ensure the PostgreSQL database and authentication services are accessible.

Configure the database connection and authentication values required by the application.

### 5. Apply Database Migrations

Review the migration runner configuration and apply the required migrations:

```bash
npm run db:migrate
```

Only run migrations against a database you are authorized to modify.

### 6. Start Development

Start the backend and frontend using the workspace scripts:

```bash
npm run dev
```

If you prefer running the applications separately, use the scripts defined in the respective workspace package manifests.

---

## Environment Configuration

Kinova uses environment-based configuration to separate development and production settings.

The configuration includes values for:

| Variable category | Purpose |
|---|---|
| Supabase URL | Authentication service endpoint |
| Supabase public key | Frontend authentication client |
| Database connection URL | PostgreSQL connection |
| Backend port | Express server configuration |
| CORS origins | Allowed frontend origins |
| Authentication configuration | Server-side token verification |

Refer to `.env.example` for the exact variable names required by the current implementation.

**Security requirements:**

- Never commit `.env` files.
- Never expose database credentials in frontend code.
- Never expose privileged Supabase service-role credentials to the browser.
- Use separate credentials for development and production.
- Rotate credentials if they are accidentally exposed.

---

## Development Commands

The root workspace provides commands for common development operations.

```bash
# Install dependencies
npm install

# Start development servers
npm run dev

# Build all workspaces
npm run build

# Type-check all workspaces
npm run typecheck

# Run database migrations
npm run db:migrate
```

Additional commands for tests and individual workspaces are defined in their respective `package.json` files.

---

## Testing and Quality Assurance

Kinova includes automated tests across frontend and backend functionality.

Testing has covered:

- Authentication flows.
- API request handling.
- Circle context management.
- Member and role management.
- Invitation workflows.
- Ownership transfer.
- Medication management.
- Task management.
- Authorization boundaries.
- Privacy-related regression cases.
- Frontend component behavior.
- Application navigation and state synchronization.

### Quality Checks

```bash
npm run typecheck

npm run build
```

Run the relevant test scripts defined in the workspace and test configuration before submitting changes.

Build success and automated test success should not be confused with live production verification. External service integrations and multi-account workflows must also be verified in their actual deployment environment.

---

## Deployment

Kinova uses independently deployed frontend and backend applications.

| Component | Platform |
|---|---|
| Frontend | Vercel |
| Backend API | Render |
| Authentication | Supabase Auth |
| Database | Supabase PostgreSQL |
| Source code | GitHub |

### Frontend

The React/Vite application is deployed through Vercel.

Production configuration must include the required frontend environment variables and the correct backend API origin.

### Backend

The Express API is deployed through Render.

The deployment configuration is maintained in:

```text
render.yaml
```

The API exposes a health endpoint:

```http
GET /health
```

### Production Checklist

- Configure production environment variables.
- Verify database connectivity.
- Verify Supabase authentication.
- Configure allowed CORS origins.
- Confirm frontend API configuration.
- Run database migrations after review.
- Verify protected API routes.
- Test invitation and ownership workflows.
- Confirm production health endpoint availability.

---

## Project Scope

Kinova is designed as a care-coordination platform, not a medical diagnosis or treatment system.

Its purpose is to improve coordination, accountability, and visibility between family members and caregivers.

It does not replace professional medical advice, emergency medical services, or clinical decision-making.

### Future Development

Potential areas of continued development include:

- More extensive WhatsApp automation.
- Improved emergency response workflows.
- Voice-based caregiver interactions.
- Doctor-friendly care summaries.
- Expanded recovery and chronic-care workflows.
- Additional accessibility and language support.
- More advanced reporting and integrations.

---

## Contributing

Contributions, issue reports, and technical feedback are welcome.

### Contribution Workflow

1. Fork the repository.
2. Create a feature branch.
3. Implement the change with the existing architecture in mind.
4. Add or update relevant tests.
5. Run type-checking and production builds.
6. Submit a pull request with a clear explanation.

### Development Guidelines

- Follow the existing TypeScript conventions.
- Keep business logic inside the appropriate backend services.
- Enforce authorization on the server.
- Use migrations for schema changes.
- Avoid exposing sensitive information in logs.
- Preserve existing functionality.
- Add regression tests for security-related changes.
- Document new environment variables and setup requirements.

---

## Team

**Outlaw Builders**

Built as part of CodeSprint 2026.

| Contributor | Role |
|---|---|
| Prem | Team Member |
| Surendra | Team Member |
| Srinivasulu | Team Member |
| Parth Mane | Team Member |

