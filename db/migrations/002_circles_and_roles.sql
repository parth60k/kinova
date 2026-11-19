-- ============================================================================
-- Kinova: Migration 002 — Circles, Roles, Invitations, Transfers, and Audit Logs
-- Enforces PRD §5, §5.1, §7.2, §7.8, and §8
-- Forward-only, additive migration preserving Phase 1 users and _migrations.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Circles Table
-- Represents a care circle organized around a single care recipient.
-- Lifecycle: ACTIVE -> CLOSED. Hard deletion and truncation are prohibited by triggers.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  recipient_name  TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_circles_status ON circles (status);

-- ----------------------------------------------------------------------------
-- 1b. Lifecycle, Hard Deletion, and Truncation Protection for Circles
-- PRD: Circles must transition ACTIVE -> CLOSED. Reopening a CLOSED circle is prohibited.
-- DELETE and TRUNCATE are prohibited.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION enforce_circle_lifecycle()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'TRUNCATE on circles is prohibited. Circles must be transitioned to CLOSED status.'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Hard deletion of circles is prohibited. Circles must be transitioned to CLOSED status (circle ID: %)', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Enforce one-way terminal lifecycle: CLOSED cannot transition back to ACTIVE
    IF OLD.status = 'CLOSED' AND NEW.status = 'ACTIVE' THEN
      RAISE EXCEPTION 'Cannot reopen a CLOSED circle. Circle lifecycle is strictly ACTIVE -> CLOSED (circle ID: %)', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_circle_hard_deletion ON circles;
DROP TRIGGER IF EXISTS trg_enforce_circle_lifecycle ON circles;
CREATE TRIGGER trg_enforce_circle_lifecycle
BEFORE DELETE OR UPDATE ON circles
FOR EACH ROW
EXECUTE FUNCTION enforce_circle_lifecycle();

DROP TRIGGER IF EXISTS trg_prevent_circle_truncate ON circles;
CREATE TRIGGER trg_prevent_circle_truncate
BEFORE TRUNCATE ON circles
FOR EACH STATEMENT
EXECUTE FUNCTION enforce_circle_lifecycle();

-- ----------------------------------------------------------------------------
-- 2. Circle Members Table
-- Maps users or restricted WhatsApp-only participants to a circle.
--
-- WhatsApp-only participant handling (PRD §5):
-- - STANDARD participants MUST have a linked user (identity_type = 'STANDARD' AND user_id IS NOT NULL).
-- - WHATSAPP_ONLY participants have no web session (identity_type = 'WHATSAPP_ONLY' AND user_id IS NULL).
-- - WHATSAPP_ONLY participants must have a verified E.164 phone_number (^\+[1-9][0-9]{6,14}$).
-- - WHATSAPP_ONLY participants CANNOT hold role = 'OWNER'.
-- - circle_id and user_id are immutable after insertion.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circle_members (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id       UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  user_id         UUID REFERENCES users(id) ON DELETE RESTRICT,
  role            TEXT NOT NULL CHECK (role IN ('OWNER', 'FAMILY_MEMBER', 'HELPER', 'RECIPIENT')),
  identity_type   TEXT NOT NULL DEFAULT 'STANDARD' CHECK (identity_type IN ('STANDARD', 'WHATSAPP_ONLY')),
  phone_number    TEXT,
  display_name    TEXT,
  status          TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REMOVED')),
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Strict identity type separation: STANDARD requires user_id; WHATSAPP_ONLY requires user_id IS NULL
  CONSTRAINT chk_member_identity_user_id CHECK (
    (identity_type = 'STANDARD' AND user_id IS NOT NULL) OR
    (identity_type = 'WHATSAPP_ONLY' AND user_id IS NULL)
  ),

  -- WhatsApp-only participants cannot be OWNER
  CONSTRAINT chk_whatsapp_only_cannot_be_owner CHECK (
    NOT (identity_type = 'WHATSAPP_ONLY' AND role = 'OWNER')
  ),

  -- WhatsApp-only participants must provide a valid E.164 phone number
  CONSTRAINT chk_whatsapp_only_phone_e164 CHECK (
    identity_type = 'STANDARD' OR (phone_number IS NOT NULL AND phone_number ~ '^\+[1-9][0-9]{6,14}$')
  ),

  -- If phone_number is present for any member, it must match E.164 format
  CONSTRAINT chk_member_phone_format CHECK (
    phone_number IS NULL OR phone_number ~ '^\+[1-9][0-9]{6,14}$'
  ),

  -- Composite unique constraint to allow composite foreign key references MATCH FULL from transfer offers
  CONSTRAINT uq_circle_member UNIQUE (circle_id, user_id)
);

-- Fast lookups
CREATE INDEX IF NOT EXISTS idx_circle_members_user ON circle_members (user_id, status)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_circle_members_circle ON circle_members (circle_id, status);

-- Phone Uniqueness across ALL active members in a circle:
-- Ensures unambiguous routing of WhatsApp incoming webhooks, action tokens, and notifications.
CREATE UNIQUE INDEX IF NOT EXISTS idx_circle_members_active_phone ON circle_members (circle_id, phone_number)
  WHERE phone_number IS NOT NULL AND status = 'ACTIVE';

-- Invariant: At most ONE active OWNER per circle (immediate unique partial index)
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_owner ON circle_members (circle_id)
  WHERE role = 'OWNER' AND status = 'ACTIVE';

-- ----------------------------------------------------------------------------
-- 2b. Immutability of circle_id and user_id in circle_members
-- Prevents cross-circle migration and identity tampering.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_membership_identity_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.circle_id <> OLD.circle_id THEN
    RAISE EXCEPTION 'circle_id is immutable once a membership is created (member ID: %)', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'user_id is immutable once a membership is created (member ID: %)', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_membership_identity_mutation ON circle_members;
CREATE TRIGGER trg_prevent_membership_identity_mutation
BEFORE UPDATE ON circle_members
FOR EACH ROW
EXECUTE FUNCTION prevent_membership_identity_mutation();

-- ----------------------------------------------------------------------------
-- 2c. Concurrency Protection: Row Locking on Circle for Owner Changes
-- Serializes concurrent owner-affecting operations on the parent circle row.
-- Explicitly branches on TG_OP, selects circle_id, and returns OLD for DELETE
-- and NEW for INSERT/UPDATE.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION lock_circle_for_owner_change()
RETURNS TRIGGER AS $$
DECLARE
  v_circle_id UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'OWNER' THEN
      v_circle_id := OLD.circle_id;
      PERFORM 1 FROM circles WHERE id = v_circle_id FOR UPDATE;
    END IF;
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.role = 'OWNER' THEN
      v_circle_id := NEW.circle_id;
      PERFORM 1 FROM circles WHERE id = v_circle_id FOR UPDATE;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'OWNER' OR NEW.role = 'OWNER' THEN
      v_circle_id := NEW.circle_id;
      PERFORM 1 FROM circles WHERE id = v_circle_id FOR UPDATE;
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lock_circle_on_owner_change ON circle_members;
CREATE TRIGGER trg_lock_circle_on_owner_change
BEFORE INSERT OR UPDATE OR DELETE ON circle_members
FOR EACH ROW
EXECUTE FUNCTION lock_circle_for_owner_change();

-- ----------------------------------------------------------------------------
-- 2d. Exactly One Active Owner Enforcement (Deferred Constraint Trigger)
--
-- Evaluates at transaction COMMIT. Queries the live status of the circle from
-- the database (never relying on queued/cached NEW.status).
-- Handles INSERT, UPDATE, DELETE explicitly.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION check_circle_active_owner_count()
RETURNS TRIGGER AS $$
DECLARE
  v_circle_id UUID;
  v_status TEXT;
  v_owner_count INT;
BEGIN
  -- Determine circle_id based on TG_TABLE_NAME and TG_OP
  IF TG_TABLE_NAME = 'circles' THEN
    IF TG_OP = 'DELETE' THEN
      v_circle_id := OLD.id;
    ELSE
      v_circle_id := NEW.id;
    END IF;
  ELSE
    -- TG_TABLE_NAME = 'circle_members'
    IF TG_OP = 'DELETE' THEN
      v_circle_id := OLD.circle_id;
    ELSIF TG_OP = 'UPDATE' THEN
      -- If circle_id changed (defense-in-depth), check OLD circle as well
      IF NEW.circle_id <> OLD.circle_id THEN
        SELECT status INTO v_status FROM circles WHERE id = OLD.circle_id;
        IF v_status = 'ACTIVE' THEN
          SELECT COUNT(*) INTO v_owner_count
          FROM circle_members
          WHERE circle_id = OLD.circle_id AND role = 'OWNER' AND status = 'ACTIVE';
          IF v_owner_count <> 1 THEN
            RAISE EXCEPTION 'Invariant violation: Active circle % must have exactly 1 active OWNER at commit, found %', OLD.circle_id, v_owner_count
              USING ERRCODE = 'integrity_constraint_violation';
          END IF;
        END IF;
      END IF;
      v_circle_id := NEW.circle_id;
    ELSE -- INSERT
      v_circle_id := NEW.circle_id;
    END IF;
  END IF;

  -- Re-query the current circle status directly from the database at commit time
  SELECT status INTO v_status FROM circles WHERE id = v_circle_id;

  -- Only enforce for existing ACTIVE circles
  IF v_status = 'ACTIVE' THEN
    SELECT COUNT(*) INTO v_owner_count
    FROM circle_members
    WHERE circle_id = v_circle_id
      AND role = 'OWNER'
      AND status = 'ACTIVE';

    IF v_owner_count <> 1 THEN
      RAISE EXCEPTION 'Invariant violation: Active circle % must have exactly 1 active OWNER at commit, found %', v_circle_id, v_owner_count
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_circle_members_owner_count ON circle_members;
CREATE CONSTRAINT TRIGGER trg_circle_members_owner_count
AFTER INSERT OR UPDATE OR DELETE ON circle_members
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION check_circle_active_owner_count();

DROP TRIGGER IF EXISTS trg_circles_owner_count ON circles;
CREATE CONSTRAINT TRIGGER trg_circles_owner_count
AFTER INSERT OR UPDATE ON circles
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION check_circle_active_owner_count();

-- Prevent deletion or removal of an active OWNER without transfer or circle closure
CREATE OR REPLACE FUNCTION prevent_active_owner_removal()
RETURNS TRIGGER AS $$
DECLARE
  v_circle_status TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'OWNER' AND OLD.status = 'ACTIVE' THEN
      SELECT status INTO v_circle_status FROM circles WHERE id = OLD.circle_id;
      IF v_circle_status = 'ACTIVE' THEN
        RAISE EXCEPTION 'Cannot delete active OWNER of an active circle (circle %). Transfer ownership or close circle first.', OLD.circle_id
          USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'OWNER' AND OLD.status = 'ACTIVE' AND NEW.status = 'REMOVED' THEN
      SELECT status INTO v_circle_status FROM circles WHERE id = OLD.circle_id;
      IF v_circle_status = 'ACTIVE' THEN
        RAISE EXCEPTION 'Cannot set active OWNER to REMOVED in an active circle (circle %). Transfer ownership or close circle first.', OLD.circle_id
          USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_active_owner_removal ON circle_members;
CREATE TRIGGER trg_prevent_active_owner_removal
BEFORE DELETE OR UPDATE ON circle_members
FOR EACH ROW
EXECUTE FUNCTION prevent_active_owner_removal();

-- ----------------------------------------------------------------------------
-- 3. Circle Invitations Table
-- Stores invitations issued by the Owner.
-- Cryptographic token hashes are stored (SHA-256), NEVER plaintext tokens.
-- Single-use, expires in 7 days (PRD §5.1, §7.2).
-- Case-insensitive uniqueness on pending email invitations.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circle_invitations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id       UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  email           TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('FAMILY_MEMBER', 'HELPER', 'RECIPIENT')),
  token_hash      TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED', 'REJECTED')),
  invited_by      UUID NOT NULL REFERENCES users(id),
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invitations_token_hash ON circle_invitations (token_hash)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_invitations_circle ON circle_invitations (circle_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_invite_email_ci ON circle_invitations (circle_id, lower(email))
  WHERE status = 'PENDING';

-- ----------------------------------------------------------------------------
-- 4. Ownership Transfer Offers Table
-- Enforces PRD §5.1: Exactly one pending ownership-transfer offer per circle.
-- Requires acceptance by an active Family Member with a full account.
-- Default expiry is 72 hours.
-- MATCH FULL composite foreign keys guarantee both users belong to this circle.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ownership_transfer_offers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id         UUID NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  current_owner_id  UUID NOT NULL REFERENCES users(id),
  proposed_owner_id UUID NOT NULL REFERENCES users(id),
  status            TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED')),
  expires_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Current owner cannot be the proposed owner
  CONSTRAINT chk_transfer_distinct_users CHECK (current_owner_id <> proposed_owner_id),

  -- Composite foreign keys with MATCH FULL strictly prevent null partial matches
  CONSTRAINT fk_transfer_current_owner FOREIGN KEY (circle_id, current_owner_id)
    REFERENCES circle_members (circle_id, user_id) MATCH FULL ON DELETE RESTRICT,
  CONSTRAINT fk_transfer_proposed_owner FOREIGN KEY (circle_id, proposed_owner_id)
    REFERENCES circle_members (circle_id, user_id) MATCH FULL ON DELETE RESTRICT
);

-- At most ONE pending transfer offer per circle (PRD §5.1)
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_pending_transfer_offer ON ownership_transfer_offers (circle_id)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_transfer_offers_target ON ownership_transfer_offers (proposed_owner_id, status);

-- ----------------------------------------------------------------------------
-- 4b. Validation and Immutability of Transfer Offer Parties
-- Validates on INSERT and UPDATE operations:
-- - Resolved offers are strictly IMMUTABLE: once an offer leaves PENDING,
--   no fields (including status, expires_at, and updated_at) may be changed.
-- - While PENDING, circle_id, current_owner_id, and proposed_owner_id are strictly IMMUTABLE.
-- - Preserves valid transition from PENDING to ACCEPTED, REJECTED, EXPIRED, or CANCELLED.
-- - On PENDING creation or update: validates that current_owner_id is the active
--   OWNER and proposed_owner_id is an active STANDARD FAMILY_MEMBER.
-- - Does NOT demand current_owner_id be OWNER after demotion during acceptance.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION validate_transfer_offer_parties()
RETURNS TRIGGER AS $$
DECLARE
  v_current_role TEXT;
  v_current_status TEXT;
  v_proposed_role TEXT;
  v_proposed_status TEXT;
  v_proposed_identity TEXT;
BEGIN
  -- On UPDATE: enforce strict immutability
  IF TG_OP = 'UPDATE' THEN
    -- If the offer is already in a terminal/resolved state, reject ANY update to any field
    IF OLD.status <> 'PENDING' THEN
      RAISE EXCEPTION 'Cannot update a resolved transfer offer. Resolved offers are immutable (offer ID: %, status: %)', OLD.id, OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;

    -- While PENDING, parties and circle associations are strictly immutable
    IF NEW.circle_id <> OLD.circle_id THEN
      RAISE EXCEPTION 'circle_id is immutable on ownership transfer offers (offer ID: %)', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.current_owner_id <> OLD.current_owner_id THEN
      RAISE EXCEPTION 'current_owner_id is immutable on ownership transfer offers (offer ID: %)', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.proposed_owner_id <> OLD.proposed_owner_id THEN
      RAISE EXCEPTION 'proposed_owner_id is immutable on ownership transfer offers (offer ID: %)', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  -- Validate participant eligibility when creating or maintaining a PENDING offer
  IF (TG_OP = 'INSERT' AND NEW.status = 'PENDING') OR
     (TG_OP = 'UPDATE' AND OLD.status = 'PENDING' AND NEW.status = 'PENDING') THEN
    SELECT role, status INTO v_current_role, v_current_status
    FROM circle_members
    WHERE circle_id = NEW.circle_id AND user_id = NEW.current_owner_id;

    IF v_current_role <> 'OWNER' OR v_current_status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Ownership transfer initiator must be the active OWNER of the circle'
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT role, status, identity_type INTO v_proposed_role, v_proposed_status, v_proposed_identity
    FROM circle_members
    WHERE circle_id = NEW.circle_id AND user_id = NEW.proposed_owner_id;

    IF v_proposed_role <> 'FAMILY_MEMBER' OR v_proposed_status <> 'ACTIVE' OR v_proposed_identity <> 'STANDARD' THEN
      RAISE EXCEPTION 'Ownership transfer recipient must be an active STANDARD FAMILY_MEMBER in the circle'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_transfer_offer_parties ON ownership_transfer_offers;
CREATE TRIGGER trg_validate_transfer_offer_parties
BEFORE INSERT OR UPDATE ON ownership_transfer_offers
FOR EACH ROW
EXECUTE FUNCTION validate_transfer_offer_parties();

-- ----------------------------------------------------------------------------
-- 4c. Deletion and Truncation Protection for Ownership Transfer Offers
-- Transfer offers must be retained as historical records; deletion is prohibited.
-- Status must transition PENDING -> ACCEPTED, REJECTED, EXPIRED, or CANCELLED.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_transfer_offer_deletion()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'TRUNCATE on ownership_transfer_offers is prohibited.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RAISE EXCEPTION 'Deletion of ownership transfer offers is prohibited. Offers must be retained and transitioned to ACCEPTED, REJECTED, EXPIRED, or CANCELLED (offer ID: %)', OLD.id
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_transfer_offer_deletion ON ownership_transfer_offers;
CREATE TRIGGER trg_prevent_transfer_offer_deletion
BEFORE DELETE ON ownership_transfer_offers
FOR EACH ROW
EXECUTE FUNCTION prevent_transfer_offer_deletion();

DROP TRIGGER IF EXISTS trg_prevent_transfer_offer_truncate ON ownership_transfer_offers;
CREATE TRIGGER trg_prevent_transfer_offer_truncate
BEFORE TRUNCATE ON ownership_transfer_offers
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_transfer_offer_deletion();

-- ----------------------------------------------------------------------------
-- 5. Audit Logs Table
-- Immutable, append-only audit log for administrative, role, invitation, and transfer events.
-- PRD §7.8: Audit records cannot be hard-deleted or modified through the application.
--
-- Audit retention policy:
-- Both circle_id and actor_id use ON DELETE RESTRICT:
-- - Hard deletion of users or circles that possess audit records is prohibited.
-- - User offboarding in Kinova is an application deactivation process (PRD §5.1),
--   anonymizing or deactivating account credentials without deleting historical rows.
-- - actor_label is an INSERT-TIME SNAPSHOT, preserving human attribution permanently.
--
-- Security note: Triggers provide defense-in-depth against application DB roles.
-- The application connecting role must NOT be a superuser or table owner and must
-- be granted only INSERT and SELECT privileges on audit_logs.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id       UUID NOT NULL REFERENCES circles(id) ON DELETE RESTRICT,
  actor_id        UUID REFERENCES users(id) ON DELETE RESTRICT,
  actor_label     TEXT NOT NULL DEFAULT 'System',
  action          TEXT NOT NULL CHECK (action IN (
    'CIRCLE_CREATED',
    'CIRCLE_UPDATED',
    'MEMBER_INVITED',
    'INVITATION_REVOKED',
    'INVITATION_REJECTED',
    'INVITATION_ACCEPTED',
    'INVITATION_EXPIRED',
    'MEMBER_ROLE_CHANGED',
    'MEMBER_REMOVED',
    'OWNERSHIP_TRANSFER_REQUESTED',
    'OWNERSHIP_TRANSFER_ACCEPTED',
    'OWNERSHIP_TRANSFER_REJECTED',
    'OWNERSHIP_TRANSFER_CANCELLED',
    'OWNERSHIP_TRANSFER_EXPIRED'
  )),
  resource_type   TEXT NOT NULL CHECK (resource_type IN ('circle', 'member', 'invitation', 'ownership_transfer')),
  resource_id     TEXT,
  details         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_circle_created ON audit_logs (circle_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (circle_id, actor_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5b. Database-Level Audit Immutability (Append-Only Enforcement)
-- Triggers reject any UPDATE, DELETE, or TRUNCATE operations on audit_logs.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % operations are prohibited', TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_modification();

DROP TRIGGER IF EXISTS trg_audit_logs_no_delete ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_modification();

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
BEFORE TRUNCATE ON audit_logs
FOR EACH STATEMENT
EXECUTE FUNCTION prevent_audit_log_modification();

-- ----------------------------------------------------------------------------
-- Record Migration
-- ----------------------------------------------------------------------------
INSERT INTO _migrations (name) VALUES ('002_circles_and_roles')
  ON CONFLICT (name) DO NOTHING;
