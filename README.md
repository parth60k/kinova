# Kinova.

**WhatsApp-first family care coordination platform.**

Kinova helps families coordinate medication confirmations, care tasks, reminders, and escalation for an ageing parent or care recipient. Confirmed care replaces assumed care.

## Architecture

| Layer | Technology |
|---|---|
| Frontend | React + Vite + TypeScript + Tailwind CSS |
| Backend | Node.js + Express + TypeScript |
| Database | PostgreSQL (Supabase hosted) |
| Auth | Supabase Auth |
| Hosting | Cloudflare Pages (web) + Render (API) |

Monorepo managed with npm workspaces:

```
kinova/
├── apps/web/         # React SPA (Cloudflare Pages)
├── apps/api/         # Express API (Render)
├── packages/shared/  # Shared types and constants
├── db/               # Migrations and seed data
└── docs/             # PRD, architecture, roadmap
```

## Setup

### Prerequisites

- Node.js ≥ 20
- npm ≥ 10
- A Supabase project

### Local development

```bash
# 1. Clone and install
git clone <repo-url>
cd kinova
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your Supabase credentials

# 3. Run database migration
npx tsx db/migrate.ts

# 4. Start development servers
npm run dev:api   # API on http://localhost:3001
npm run dev:web   # Web on http://localhost:5173
```

### Environment variables

See [`.env.example`](.env.example) for the full list. Key variables:

| Variable | Used by | Description |
|---|---|---|
| `SUPABASE_URL` | API | Supabase project URL |
| `SUPABASE_ANON_KEY` | API | Supabase anon/publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | API only | Server-side service role key (never expose to frontend) |
| `DATABASE_URL` | API | PostgreSQL connection string |
| `PORT` | API | API server port (default: 3001) |
| `CORS_ORIGIN` | API | Allowed frontend origin(s) |
| `VITE_SUPABASE_URL` | Web | Supabase URL for frontend |
| `VITE_SUPABASE_ANON_KEY` | Web | Supabase anon key for frontend auth |
| `VITE_API_URL` | Web | Backend API URL |

### Database migrations

```bash
npx tsx db/migrate.ts
```

Migrations are in `db/migrations/` and applied in filename order. The runner tracks applied migrations in a `_migrations` table.

## Deployment

### Frontend (Cloudflare Pages)

- **Build command:** `npm install && npm run build:shared && npm run build:web`
- **Output directory:** `apps/web/dist`
- **Environment variables:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL`

### API (Render)

- **Build command:** `npm install && npm run build:shared && npm run build:api`
- **Start command:** `node apps/api/dist/index.js`
- **Environment variables:** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `PORT`, `CORS_ORIGIN`, `NODE_ENV=production`

## Implementation status

- [x] Phase 0 — Repository audit
- [ ] Phase 1 — Deployable foundation *(current)*
- [ ] Phase 2 — Circle and authorization
- [ ] Phase 3 — Medication and confirmation
- [ ] Phase 4 — Background jobs and escalation
- [ ] Phase 5 — Demo hardening
- [ ] Phase 6 — Real integrations

## Docs

- [PRD](docs/PRD.md) — Product requirements
- [Architecture](docs/ARCHITECTURE.md) — System design
- [Implementation Roadmap](docs/IMPLEMENTATION_ROADMAP.md) — Phased execution plan
