-- ============================================================================
-- Kinova: Migration 001 — Initial schema
-- Creates the app users table and migration tracking.
-- ============================================================================

-- Migration tracking table
CREATE TABLE IF NOT EXISTS _migrations (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Application users table
-- Maps Supabase Auth identity → Kinova app user.
-- All circle memberships, assignments, and audit trails reference this table.
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_id       UUID NOT NULL UNIQUE,          -- Supabase Auth user ID
  email         TEXT,
  display_name  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast lookup by auth_id (login flow)
CREATE INDEX IF NOT EXISTS idx_users_auth_id ON users (auth_id);

-- Index for email lookups (invitations, search)
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email) WHERE email IS NOT NULL;

-- Record this migration
INSERT INTO _migrations (name) VALUES ('001_init')
  ON CONFLICT (name) DO NOTHING;
