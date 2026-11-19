/**
 * Migration 002 Static & Contract Validation Test
 *
 * NOTE: This is a static analysis and contract validation test.
 * It verifies SQL structure, triggers, check constraints, MATCH FULL foreign keys,
 * concurrency locking triggers, E.164 validation, DELETE/TRUNCATE protection,
 * transfer offer immutability, and alignment with packages/shared.
 *
 * It is strictly a static/contract check, NOT a live PostgreSQL runtime execution test.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  CIRCLE_ROLES,
  INVITABLE_ROLES,
  MEMBER_IDENTITY_TYPES,
  AUDIT_ACTIONS,
} from '../packages/shared/src/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('========================================================');
console.log('Kinova: Migration 002 Static Contract Validation');
console.log('========================================================\n');

const migrationPath = path.resolve(__dirname, '../db/migrations/002_circles_and_roles.sql');
assert(fs.existsSync(migrationPath), 'Migration file 002_circles_and_roles.sql exists');

const sql = fs.readFileSync(migrationPath, 'utf-8');

// 1. Table Definitions
console.log('\n--- 1. Required Table Definitions ---');
const tables = [
  'circles',
  'circle_members',
  'circle_invitations',
  'ownership_transfer_offers',
  'audit_logs',
];
for (const table of tables) {
  const tableRegex = new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${table}\\b`, 'i');
  assert(tableRegex.test(sql), `Table "${table}" defined with CREATE TABLE IF NOT EXISTS`);
}

// 2. Circle Lifecycle, Deletion & Truncation Protection
console.log('\n--- 2. Circle Lifecycle, Deletion & Truncation Protection ---');
assert(
  /enforce_circle_lifecycle\s*\(\s*\)/i.test(sql),
  'Function enforce_circle_lifecycle() defined'
);
assert(
  /enforce_circle_lifecycle\s*\(\s*\)[\s\S]+?TG_OP\s*=\s*'TRUNCATE'/i.test(sql),
  'Function enforce_circle_lifecycle() explicitly handles TG_OP = "TRUNCATE"'
);
assert(
  /enforce_circle_lifecycle\s*\(\s*\)[\s\S]+?TG_OP\s*=\s*'DELETE'/i.test(sql),
  'Function enforce_circle_lifecycle() explicitly handles TG_OP = "DELETE"'
);
assert(
  /enforce_circle_lifecycle\s*\(\s*\)[\s\S]+?OLD\.status\s*=\s*'CLOSED'\s+AND\s+NEW\.status\s*=\s*'ACTIVE'/i.test(sql),
  'enforce_circle_lifecycle() strictly prevents CLOSED circles from transitioning back to ACTIVE'
);
assert(
  /CREATE\s+TRIGGER\s+trg_enforce_circle_lifecycle\s+BEFORE\s+DELETE\s+OR\s+UPDATE\s+ON\s+circles\s+FOR\s+EACH\s+ROW/i.test(sql),
  'Trigger trg_enforce_circle_lifecycle protects circles against DELETE and invalid status transitions'
);
assert(
  /CREATE\s+TRIGGER\s+trg_prevent_circle_truncate\s+BEFORE\s+TRUNCATE\s+ON\s+circles\s+FOR\s+EACH\s+STATEMENT/i.test(sql),
  'Trigger trg_prevent_circle_truncate protects circles against TRUNCATE for each statement'
);

// 3. Foreign Keys, Cascades & MATCH FULL
console.log('\n--- 3. Foreign Keys & Cascading Deletes / Restrictions ---');
assert(
  /circle_members[\s\S]+?circle_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+circles\(id\)\s+ON\s+DELETE\s+CASCADE/i.test(sql),
  'circle_members.circle_id references circles(id) ON DELETE CASCADE'
);
assert(
  /circle_members[\s\S]+?user_id\s+UUID\s+REFERENCES\s+users\(id\)\s+ON\s+DELETE\s+RESTRICT/i.test(sql),
  'circle_members.user_id references users(id) ON DELETE RESTRICT (prevents silent owner deletion cascade)'
);
assert(
  /fk_transfer_current_owner\s+FOREIGN\s+KEY\s*\(\s*circle_id,\s*current_owner_id\s*\)\s*REFERENCES\s+circle_members\s*\(\s*circle_id,\s*user_id\s*\)\s*MATCH\s+FULL\s+ON\s+DELETE\s+RESTRICT/i.test(sql),
  'fk_transfer_current_owner uses MATCH FULL ON DELETE RESTRICT'
);
assert(
  /fk_transfer_proposed_owner\s+FOREIGN\s+KEY\s*\(\s*circle_id,\s*proposed_owner_id\s*\)\s*REFERENCES\s+circle_members\s*\(\s*circle_id,\s*user_id\s*\)\s*MATCH\s+FULL\s+ON\s+DELETE\s+RESTRICT/i.test(sql),
  'fk_transfer_proposed_owner uses MATCH FULL ON DELETE RESTRICT'
);
assert(
  /chk_transfer_distinct_users\s+CHECK\s*\(\s*current_owner_id\s*<>\s*proposed_owner_id\s*\)/i.test(sql),
  'chk_transfer_distinct_users prevents transferring ownership to oneself'
);
assert(
  /audit_logs[\s\S]+?circle_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+circles\(id\)\s+ON\s+DELETE\s+RESTRICT/i.test(sql),
  'audit_logs.circle_id references circles(id) ON DELETE RESTRICT'
);
assert(
  /audit_logs[\s\S]+?actor_id\s+UUID\s+REFERENCES\s+users\(id\)\s+ON\s+DELETE\s+RESTRICT/i.test(sql),
  'audit_logs.actor_id references users(id) ON DELETE RESTRICT'
);
assert(
  /actor_label\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'System'/i.test(sql),
  'audit_logs.actor_label preserves insert-time snapshot of actor identity'
);

// 4. Immutability & Deletion Protection of Transfer Offers
console.log('\n--- 4. Immutability & Deletion Protection of Transfer Offers ---');
assert(
  /CREATE\s+TRIGGER\s+trg_validate_transfer_offer_parties\s+BEFORE\s+INSERT\s+OR\s+UPDATE\s+ON\s+ownership_transfer_offers/i.test(sql),
  'Trigger trg_validate_transfer_offer_parties fires BEFORE INSERT OR UPDATE on ownership_transfer_offers'
);
assert(
  /validate_transfer_offer_parties\s*\(\s*\)[\s\S]+?IF\s+OLD\.status\s*<>\s*'PENDING'\s+THEN[\s\S]+?RAISE\s+EXCEPTION/i.test(sql),
  'validate_transfer_offer_parties rejects ANY update to resolved transfer offers (including expires_at and updated_at)'
);
assert(
  /validate_transfer_offer_parties\s*\(\s*\)[\s\S]+?NEW\.circle_id\s*<>\s*OLD\.circle_id[\s\S]+?NEW\.current_owner_id\s*<>\s*OLD\.current_owner_id[\s\S]+?NEW\.proposed_owner_id\s*<>\s*OLD\.proposed_owner_id/i.test(sql),
  'validate_transfer_offer_parties enforces immutability of circle_id, current_owner_id, and proposed_owner_id'
);
assert(
  /validate_transfer_offer_parties\s*\(\s*\)[\s\S]+?v_proposed_role\s*<>\s*'FAMILY_MEMBER'[\s\S]+?v_proposed_identity\s*<>\s*'STANDARD'/i.test(sql),
  'validate_transfer_offer_parties validates target is active STANDARD FAMILY_MEMBER on PENDING offers'
);
assert(
  /prevent_transfer_offer_deletion\s*\(\s*\)/i.test(sql),
  'Function prevent_transfer_offer_deletion() defined'
);
assert(
  /CREATE\s+TRIGGER\s+trg_prevent_transfer_offer_deletion\s+BEFORE\s+DELETE\s+ON\s+ownership_transfer_offers/i.test(sql),
  'Trigger trg_prevent_transfer_offer_deletion rejects DELETE operations on ownership_transfer_offers'
);
assert(
  /CREATE\s+TRIGGER\s+trg_prevent_transfer_offer_truncate\s+BEFORE\s+TRUNCATE\s+ON\s+ownership_transfer_offers/i.test(sql),
  'Trigger trg_prevent_transfer_offer_truncate rejects TRUNCATE operations on ownership_transfer_offers'
);

// 5. Concurrency Protection & Row Locking
console.log('\n--- 5. Concurrency Protection & Row Locking ---');
assert(
  /lock_circle_for_owner_change\s*\(\s*\)[\s\S]+?IF\s+TG_OP\s*=\s*'DELETE'[\s\S]+?v_circle_id\s*:=\s*OLD\.circle_id[\s\S]+?RETURN\s+OLD/i.test(sql),
  'lock_circle_for_owner_change explicitly handles TG_OP = "DELETE", uses OLD.circle_id, and returns OLD'
);
assert(
  /lock_circle_for_owner_change\s*\(\s*\)[\s\S]+?ELSIF\s+TG_OP\s*=\s*'INSERT'[\s\S]+?v_circle_id\s*:=\s*NEW\.circle_id[\s\S]+?RETURN\s+NEW/i.test(sql),
  'lock_circle_for_owner_change explicitly handles TG_OP = "INSERT", uses NEW.circle_id, and returns NEW'
);
assert(
  /lock_circle_for_owner_change\s*\(\s*\)[\s\S]+?ELSIF\s+TG_OP\s*=\s*'UPDATE'[\s\S]+?v_circle_id\s*:=\s*NEW\.circle_id[\s\S]+?RETURN\s+NEW/i.test(sql),
  'lock_circle_for_owner_change explicitly handles TG_OP = "UPDATE", uses NEW.circle_id, and returns NEW'
);
assert(
  /PERFORM\s+1\s+FROM\s+circles\s+WHERE\s+id\s*=\s*v_circle_id\s+FOR\s+UPDATE/i.test(sql),
  'lock_circle_for_owner_change locks parent circle row FOR UPDATE for every owner-affecting operation'
);
assert(
  /CREATE\s+TRIGGER\s+trg_lock_circle_on_owner_change\s+BEFORE\s+INSERT\s+OR\s+UPDATE\s+OR\s+DELETE\s+ON\s+circle_members/i.test(sql),
  'Trigger trg_lock_circle_on_owner_change serializes concurrent owner modifications on circle row'
);
assert(
  /prevent_membership_identity_mutation\s*\(\s*\)/i.test(sql),
  'Function prevent_membership_identity_mutation() enforces immutability of circle_id and user_id'
);
assert(
  /CREATE\s+TRIGGER\s+trg_prevent_membership_identity_mutation\s+BEFORE\s+UPDATE\s+ON\s+circle_members/i.test(sql),
  'Trigger trg_prevent_membership_identity_mutation prevents modifying circle_id or user_id'
);

// 6. Exactly One Active Owner Enforcement
console.log('\n--- 6. Exactly One Active Owner Enforcement ---');
assert(
  /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_one_active_owner\s+ON\s+circle_members\s*\(\s*circle_id\s*\)\s*WHERE\s+role\s*=\s*'OWNER'\s+AND\s+status\s*=\s*'ACTIVE'/i.test(
    sql
  ),
  'Immediate partial unique index idx_one_active_owner enforces at most 1 active OWNER'
);
assert(
  /check_circle_active_owner_count\s*\(\s*\)[\s\S]+?TG_OP\s*=\s*'DELETE'[\s\S]+?TG_OP\s*=\s*'UPDATE'[\s\S]+?INSERT/i.test(sql),
  'Function check_circle_active_owner_count() explicitly handles TG_OP for INSERT, UPDATE, and DELETE'
);
assert(
  /check_circle_active_owner_count\s*\(\s*\)[\s\S]+?SELECT\s+status\s+INTO\s+v_status\s+FROM\s+circles\s+WHERE\s+id\s*=\s*v_circle_id/i.test(sql),
  'Function check_circle_active_owner_count() re-queries live status from circles table'
);
assert(
  /CREATE\s+CONSTRAINT\s+TRIGGER\s+trg_circle_members_owner_count[\s\S]+?DEFERRABLE\s+INITIALLY\s+DEFERRED/i.test(sql),
  'Deferred constraint trigger trg_circle_members_owner_count verifies exactly 1 owner at commit'
);
assert(
  /CREATE\s+CONSTRAINT\s+TRIGGER\s+trg_circles_owner_count[\s\S]+?DEFERRABLE\s+INITIALLY\s+DEFERRED/i.test(sql),
  'Deferred constraint trigger trg_circles_owner_count verifies exactly 1 owner at commit'
);

// 7. Token & Invitation Constraints
console.log('\n--- 7. Token & Invitation Constraints ---');
assert(
  /token_hash\s+TEXT\s+NOT\s+NULL\s+UNIQUE\s+CHECK\s*\(\s*token_hash\s*~\s*'\^\[0-9a-f\]\{64\}\$'\s*\)/i.test(sql),
  'token_hash validated with CHECK constraint for exactly 64 lowercase hex characters'
);
assert(
  /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_pending_invite_email_ci\s+ON\s+circle_invitations\s*\(\s*circle_id,\s*lower\s*\(\s*email\s*\)\s*\)\s*WHERE\s+status\s*=\s*'PENDING'/i.test(
    sql
  ),
  'Case-insensitive unique index idx_pending_invite_email_ci on lower(email)'
);

// 8. WhatsApp Identity & E.164 Phone Format
console.log('\n--- 8. WhatsApp Identity & E.164 Phone Format ---');
assert(
  /chk_member_identity_user_id\s+CHECK\s*\(\s*\(\s*identity_type\s*=\s*'STANDARD'\s+AND\s+user_id\s+IS\s+NOT\s+NULL\s*\)\s+OR\s+\(\s*identity_type\s*=\s*'WHATSAPP_ONLY'\s+AND\s+user_id\s+IS\s+NULL\s*\)\s*\)/i.test(
    sql
  ),
  'chk_member_identity_user_id strictly enforces: STANDARD => user_id NOT NULL, WHATSAPP_ONLY => user_id IS NULL'
);
assert(
  /chk_whatsapp_only_cannot_be_owner\s+CHECK\s*\(\s*NOT\s*\(\s*identity_type\s*=\s*'WHATSAPP_ONLY'\s+AND\s+role\s*=\s*'OWNER'\s*\)\s*\)/i.test(
    sql
  ),
  'chk_whatsapp_only_cannot_be_owner prevents WHATSAPP_ONLY from holding OWNER role'
);
assert(
  /chk_whatsapp_only_phone_e164\s+CHECK\s*\([\s\S]+?phone_number\s*~\s*'\^\\\[\+\]\[1-9\]\[0-9\]\{6,14\}\$'/i.test(sql) ||
  /phone_number\s*~\s*'\^\\\+\[1-9\]\[0-9\]\{6,14\}\$'/i.test(sql),
  'chk_whatsapp_only_phone_e164 enforces E.164 phone format (^+[1-9][0-9]{6,14}$)'
);
assert(
  /idx_circle_members_active_phone\s+ON\s+circle_members\s*\(\s*circle_id,\s*phone_number\s*\)\s*WHERE\s+phone_number\s+IS\s+NOT\s+NULL\s+AND\s+status\s*=\s*'ACTIVE'/i.test(
    sql
  ),
  'idx_circle_members_active_phone enforces unique active phone number per circle across all active members'
);

// 9. Database-Level Audit Immutability
console.log('\n--- 9. Database-Level Audit Immutability ---');
assert(
  /prevent_audit_log_modification\s*\(\s*\)/i.test(sql),
  'Trigger function prevent_audit_log_modification() rejects updates, deletes, and truncates'
);
assert(
  /CREATE\s+TRIGGER\s+trg_audit_logs_no_update\s+BEFORE\s+UPDATE\s+ON\s+audit_logs/i.test(sql),
  'Trigger trg_audit_logs_no_update blocks all UPDATE operations on audit_logs'
);
assert(
  /CREATE\s+TRIGGER\s+trg_audit_logs_no_delete\s+BEFORE\s+DELETE\s+ON\s+audit_logs/i.test(sql),
  'Trigger trg_audit_logs_no_delete blocks all DELETE operations on audit_logs'
);
assert(
  /CREATE\s+TRIGGER\s+trg_audit_logs_no_truncate\s+BEFORE\s+TRUNCATE\s+ON\s+audit_logs/i.test(sql),
  'Trigger trg_audit_logs_no_truncate blocks all TRUNCATE operations on audit_logs'
);

// 10. Type Alignment with packages/shared
console.log('\n--- 10. Type Alignment with packages/shared ---');
for (const role of CIRCLE_ROLES) {
  assert(
    new RegExp(`role\\s+TEXT[^;]+'${role}'`, 'i').test(sql),
    `circle_members CHECK constraint includes role '${role}'`
  );
}
for (const invRole of INVITABLE_ROLES) {
  assert(
    new RegExp(`circle_invitations[\\s\\S]+?role\\s+TEXT[^;]+'${invRole}'`, 'i').test(sql),
    `circle_invitations CHECK constraint includes invitable role '${invRole}'`
  );
}
assert(
  !/circle_invitations[\s\S]+?role\s+TEXT[^;]+'OWNER'/i.test(sql),
  'circle_invitations CHECK constraint EXCLUDES OWNER role'
);

assert(
  /circle_invitations[\s\S]+?status\s+TEXT[^;]+'REJECTED'/i.test(sql),
  "circle_invitations CHECK constraint includes status 'REJECTED'"
);

for (const idType of MEMBER_IDENTITY_TYPES) {
  assert(
    new RegExp(`identity_type\\s+TEXT[^;]+'${idType}'`, 'i').test(sql),
    `circle_members identity_type includes '${idType}'`
  );
}

for (const action of AUDIT_ACTIONS) {
  assert(
    new RegExp(`action\\s+TEXT[^;]+'${action}'`, 'i').test(sql),
    `audit_logs CHECK constraint includes audit action '${action}'`
  );
}

// 11. Migration Tracking & Phase 1 Preservation
console.log('\n--- 11. Migration Tracking & Non-Destructive Safety ---');
assert(
  /INSERT\s+INTO\s+_migrations\s*\(\s*name\s*\)\s*VALUES\s*\(\s*'002_circles_and_roles'\s*\)\s*ON\s+CONFLICT/i.test(
    sql
  ),
  'Migration records itself into _migrations table on conflict do nothing'
);
assert(!/\bDROP\s+TABLE\b/i.test(sql), 'Migration contains zero destructive DROP TABLE statements');
assert(!/\bDROP\s+COLUMN\b/i.test(sql), 'Migration contains zero destructive DROP COLUMN statements');

console.log('\n========================================================');
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log('========================================================');

if (failed > 0) {
  process.exit(1);
}
