-- ============================================================================
-- Kinova: Migration 003 — Database-Backed Reauth Replay & Shared Rate Limiting
-- Enforces PRD §5.1 single-use ownership transfer re-authentication proofs and
-- shared distributed rate limiting across multi-instance deployments.
-- Forward-only, additive migration.
-- ============================================================================

-- Table: consumed_reauth_tokens
-- Atomic, database-backed replay protection for single-use reauth proofs
CREATE TABLE IF NOT EXISTS consumed_reauth_tokens (
  jti         TEXT PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for TTL pruning on consumed reauth tokens
CREATE INDEX IF NOT EXISTS idx_consumed_reauth_tokens_expires
  ON consumed_reauth_tokens (expires_at);

-- Table: rate_limits
-- Shared atomic rate limiting across multiple API instances and restarts
CREATE TABLE IF NOT EXISTS rate_limits (
  key         TEXT PRIMARY KEY,
  points      INT NOT NULL DEFAULT 1,
  expire_at   TIMESTAMPTZ NOT NULL
);

-- Index for TTL cleanup on expired rate limits
CREATE INDEX IF NOT EXISTS idx_rate_limits_expire_at
  ON rate_limits (expire_at);

-- Record Migration in _migrations tracking table
INSERT INTO _migrations (name) VALUES ('003_reauth_replay_protection')
  ON CONFLICT (name) DO NOTHING;
