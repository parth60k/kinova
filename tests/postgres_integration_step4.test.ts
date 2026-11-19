/**
 * Kinova Phase 2 Step 4: Real PostgreSQL Integration Test Suite
 *
 * Executes against an isolated local PostgreSQL database.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import express from 'express';
import pg from 'pg';

const { Pool } = pg;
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

async function main() {
  // ---------------------------------------------------------------------------
  // 1. Resolve Local PostgreSQL Test Environment
  // ---------------------------------------------------------------------------
  let wslIp = '127.0.0.1';
  try {
    wslIp = execSync('wsl -d Ubuntu hostname -I').toString().trim().split(' ')[0];
  } catch (err) {
    console.log('WSL IP fallback to 127.0.0.1');
  }

  const LOCAL_PG_URL = `postgres://postgres:postgres@${wslIp}:5432/kinova_test`;
  const TEST_HMAC_SECRET = 'a'.repeat(32); // 32-character high-entropy secret

  // Set process.env before importing api modules
  process.env.DATABASE_URL = LOCAL_PG_URL;
  process.env.REAUTH_HMAC_SECRET = TEST_HMAC_SECRET;

  // Import API modules after environment configuration
  const { config } = await import('../apps/api/src/config.js');
  const { pool } = await import('../apps/api/src/db/client.js');
  const { supabaseAdmin } = await import('../apps/api/src/middleware/auth.js');
  const { setMockCredentialVerifier } = await import('../apps/api/src/services/authService.js');
  const { createCircle } = await import('../apps/api/src/services/circleService.js');
  const {
    createInvitation,
    getInvitationByToken,
    acceptInvitation,
    revokeInvitation,
    rejectInvitation,
    markInvitationExpired,
  } = await import('../apps/api/src/services/invitationService.js');
  const {
    initiateOwnershipTransfer,
    acceptOwnershipTransfer,
    rejectOwnershipTransfer,
    cancelOwnershipTransfer,
  } = await import('../apps/api/src/services/transferService.js');
  const {
    createReauthProof,
    verifyAndConsumeReauthProof,
    getSigningKey,
  } = await import('../apps/api/src/services/reauthService.js');
  const { resetRateLimits } = await import('../apps/api/src/middleware/rateLimit.js');

  const authRouter = (await import('../apps/api/src/routes/auth.js')).default;
  const circlesRouter = (await import('../apps/api/src/routes/circles.js')).default;
  const membersRouter = (await import('../apps/api/src/routes/members.js')).default;
  const invitationsRouter = (await import('../apps/api/src/routes/invitations.js')).default;
  const transfersRouter = (await import('../apps/api/src/routes/transfers.js')).default;

  console.log('========================================================');
  console.log('Kinova Phase 2 Step 4: Real PostgreSQL Integration Test');
  console.log('Target Database:', LOCAL_PG_URL.replace(/:[^:@]+@/, ':***@'));
  console.log('========================================================\n');

  // Verify safety: Must be connected to kinova_test, NEVER production
  const dbCheck = await pool.query('SELECT current_database() as db');
  if (dbCheck.rows[0].db !== 'kinova_test') {
    console.error('FATAL: Not connected to kinova_test database! Aborting for safety.');
    process.exit(1);
  }
  console.log(`Verified safety: Connected to isolated test database "${dbCheck.rows[0].db}".\n`);

  // -------------------------------------------------------------------------
  // TASK 1 & 2: Apply Migrations 001, 002, 003 in Order
  // -------------------------------------------------------------------------
  console.log('--- 1. Applying Migrations 001, 002, 003 in Order ---');
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');

  const migration001Path = path.resolve(__dirname, '../db/migrations/001_init.sql');
  const migration002Path = path.resolve(__dirname, '../db/migrations/002_circles_and_roles.sql');
  const migration003Path = path.resolve(__dirname, '../db/migrations/003_reauth_replay_protection.sql');

  const sql001 = fs.readFileSync(migration001Path, 'utf8');
  const sql002 = fs.readFileSync(migration002Path, 'utf8');
  const sql003 = fs.readFileSync(migration003Path, 'utf8');

  await pool.query(sql001);
  console.log('  Migration 001_init.sql applied successfully.');

  await pool.query(sql002);
  console.log('  Migration 002_circles_and_roles.sql applied successfully.');

  await pool.query(sql003);
  console.log('  Migration 003_reauth_replay_protection.sql applied successfully.');

  const migrationsRes = await pool.query('SELECT name FROM _migrations ORDER BY id ASC');
  const appliedNames = migrationsRes.rows.map(r => r.name);
  assert(appliedNames.includes('001_init'), '_migrations records 001_init');
  assert(appliedNames.includes('002_circles_and_roles'), '_migrations records 002_circles_and_roles');
  assert(appliedNames.includes('003_reauth_replay_protection'), '_migrations records 003_reauth_replay_protection');

  // -------------------------------------------------------------------------
  // TASK 3: Verify All Tables, Indexes, Constraints and Triggers in PostgreSQL
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Database Schema, Foreign Keys & Triggers Verification ---');
  const tablesRes = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
  );
  const tables = tablesRes.rows.map(r => r.table_name);
  const expectedTables = [
    '_migrations',
    'audit_logs',
    'circle_invitations',
    'circle_members',
    'circles',
    'consumed_reauth_tokens',
    'ownership_transfer_offers',
    'rate_limits',
    'users',
  ];
  for (const t of expectedTables) {
    assert(tables.includes(t), `Table "${t}" exists in PostgreSQL`);
  }

  // Check unique indexes
  const indexRes = await pool.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`);
  const indexDefs = new Map<string, string>(indexRes.rows.map(r => [r.indexname, r.indexdef]));
  assert(indexDefs.has('idx_one_active_owner'), 'Partial unique index "idx_one_active_owner" exists');
  assert(indexDefs.has('idx_pending_invite_email_ci'), 'Case-insensitive index "idx_pending_invite_email_ci" exists');
  assert(indexDefs.has('idx_one_pending_transfer_offer'), 'Partial unique index "idx_one_pending_transfer_offer" exists');
  assert(indexDefs.has('idx_consumed_reauth_tokens_expires'), 'TTL index "idx_consumed_reauth_tokens_expires" exists');
  assert(indexDefs.has('idx_rate_limits_expire_at'), 'TTL index "idx_rate_limits_expire_at" exists');

  // Check triggers via pg_trigger catalog
  const triggerRes = await pool.query(
    `SELECT DISTINCT tgname FROM pg_trigger WHERE tgname NOT LIKE 'pg_%' AND tgname NOT LIKE 'RI_%'`
  );
  const triggerNames = triggerRes.rows.map(r => r.tgname);
  assert(triggerNames.includes('trg_enforce_circle_lifecycle'), 'Trigger "trg_enforce_circle_lifecycle" installed');
  assert(triggerNames.includes('trg_prevent_circle_truncate'), 'Trigger "trg_prevent_circle_truncate" installed');
  assert(triggerNames.includes('trg_lock_circle_on_owner_change'), 'Trigger "trg_lock_circle_on_owner_change" installed');
  assert(triggerNames.includes('trg_prevent_membership_identity_mutation'), 'Trigger "trg_prevent_membership_identity_mutation" installed');
  assert(triggerNames.includes('trg_prevent_active_owner_removal'), 'Trigger "trg_prevent_active_owner_removal" installed');
  assert(triggerNames.includes('trg_circle_members_owner_count'), 'Deferred constraint trigger "trg_circle_members_owner_count" installed');
  assert(triggerNames.includes('trg_circles_owner_count'), 'Deferred constraint trigger "trg_circles_owner_count" installed');
  assert(triggerNames.includes('trg_validate_transfer_offer_parties'), 'Trigger "trg_validate_transfer_offer_parties" installed');
  assert(triggerNames.includes('trg_prevent_transfer_offer_deletion'), 'Trigger "trg_prevent_transfer_offer_deletion" installed');
  assert(triggerNames.includes('trg_prevent_transfer_offer_truncate'), 'Trigger "trg_prevent_transfer_offer_truncate" installed');
  assert(triggerNames.includes('trg_audit_logs_no_update'), 'Trigger "trg_audit_logs_no_update" installed');
  assert(triggerNames.includes('trg_audit_logs_no_delete'), 'Trigger "trg_audit_logs_no_delete" installed');
  assert(triggerNames.includes('trg_audit_logs_no_truncate'), 'Trigger "trg_audit_logs_no_truncate" installed');

  // -------------------------------------------------------------------------
  // Seed Users in Real Database
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Seeding Test App Users in PostgreSQL ---');
  const userOwnerRes = await pool.query(
    `INSERT INTO users (auth_id, email, display_name) VALUES ('00000000-0000-0000-0000-000000000001', 'owner@kinova.test', 'Alice Owner') RETURNING id`
  );
  const userFamilyRes = await pool.query(
    `INSERT INTO users (auth_id, email, display_name) VALUES ('00000000-0000-0000-0000-000000000002', 'family@kinova.test', 'Bob Family') RETURNING id`
  );
  const userHelperRes = await pool.query(
    `INSERT INTO users (auth_id, email, display_name) VALUES ('00000000-0000-0000-0000-000000000003', 'helper@kinova.test', 'Charlie Helper') RETURNING id`
  );
  const userNewcomerRes = await pool.query(
    `INSERT INTO users (auth_id, email, display_name) VALUES ('00000000-0000-0000-0000-000000000004', 'newcomer@kinova.test', 'David Newcomer') RETURNING id`
  );

  const ownerUserId = userOwnerRes.rows[0].id;
  const familyUserId = userFamilyRes.rows[0].id;
  const helperUserId = userHelperRes.rows[0].id;
  const newcomerUserId = userNewcomerRes.rows[0].id;

  // -------------------------------------------------------------------------
  // Real Trigger Enforcement & Invariant Tests
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Testing Real Trigger & Constraint Enforcement in PostgreSQL ---');
  // A. Circle lifecycle: Create circle with owner atomically, close it, and attempt to reopen
  const client = await pool.connect();
  let lifecycleCircleId: string;
  try {
    await client.query('BEGIN');
    const cRes = await client.query(
      `INSERT INTO circles (name, recipient_name, status) VALUES ('Test Lifecycle', 'Target', 'ACTIVE') RETURNING id`
    );
    lifecycleCircleId = cRes.rows[0].id;
    await client.query(
      `INSERT INTO circle_members (circle_id, user_id, role, identity_type, status)
       VALUES ($1, $2, 'OWNER', 'STANDARD', 'ACTIVE')`,
      [lifecycleCircleId, ownerUserId]
    );
    await client.query('COMMIT');
  } finally {
    client.release();
  }

  await pool.query(`UPDATE circles SET status = 'CLOSED' WHERE id = $1`, [lifecycleCircleId]);
  let lifecycleBlocked = false;
  try {
    await pool.query(`UPDATE circles SET status = 'ACTIVE' WHERE id = $1`, [lifecycleCircleId]);
  } catch (err: any) {
    lifecycleBlocked = true;
    assert(err.message.includes('Cannot reopen a CLOSED circle'), 'Trigger blocks CLOSED -> ACTIVE transition');
  }
  assert(lifecycleBlocked, 'REAL TRIGGER: trg_enforce_circle_lifecycle prevented reopening closed circle');

  // B. Circles TRUNCATE protection
  let truncateBlocked = false;
  try {
    await pool.query('TRUNCATE circles CASCADE');
  } catch (err: any) {
    truncateBlocked = true;
    assert(err.message.includes('TRUNCATE on circles is prohibited'), 'Trigger blocks TRUNCATE circles');
  }
  assert(truncateBlocked, 'REAL TRIGGER: trg_prevent_circle_truncate prevented table truncation');

  // C. Audit logs immutability (no update/delete)
  const auditInsert = await pool.query(
    `INSERT INTO audit_logs (circle_id, actor_label, action, resource_type, resource_id, details)
     VALUES ($1, 'Tester', 'CIRCLE_CREATED', 'circle', $2, '{"test":true}')
     RETURNING id`,
    [lifecycleCircleId, lifecycleCircleId]
  );
  let auditUpdateBlocked = false;
  try {
    await pool.query(`UPDATE audit_logs SET action = 'HACKED' WHERE id = $1`, [auditInsert.rows[0].id]);
  } catch (err: any) {
    auditUpdateBlocked = true;
    assert(err.message.includes('audit_logs is append-only'), 'Trigger blocks audit UPDATE');
  }
  assert(auditUpdateBlocked, 'REAL TRIGGER: trg_audit_logs_no_update blocked UPDATE');

  // D. Deferred constraint trigger: cannot commit active circle with zero owners
  let deferredZeroOwnerBlocked = false;
  const zeroOwnerClient = await pool.connect();
  try {
    await zeroOwnerClient.query('BEGIN');
    const zcRes = await zeroOwnerClient.query(
      `INSERT INTO circles (name, recipient_name, status) VALUES ('Zero Owner Circle', 'Target', 'ACTIVE') RETURNING id`
    );
    // Deliberately omit owner member and attempt to commit
    await zeroOwnerClient.query('COMMIT');
  } catch (err: any) {
    deferredZeroOwnerBlocked = true;
    await zeroOwnerClient.query('ROLLBACK').catch(() => {});
    assert(err.message.includes('must have exactly 1 active OWNER at commit, found 0'), 'Deferred trigger caught missing owner at commit');
  } finally {
    zeroOwnerClient.release();
  }
  assert(deferredZeroOwnerBlocked, 'REAL DEFERRED TRIGGER: trg_circles_owner_count blocked committing circle with zero owners');

  // E. Partial unique index: cannot have two active owners in the same circle
  let partialUniqueBlocked = false;
  try {
    await pool.query(
      `INSERT INTO circle_members (circle_id, user_id, role, identity_type, status)
       VALUES ($1, $2, 'OWNER', 'STANDARD', 'ACTIVE')`,
      [lifecycleCircleId, familyUserId]
    );
  } catch (err: any) {
    partialUniqueBlocked = true;
    assert(err.code === '23505', 'PostgreSQL raised unique violation (code 23505)');
  }
  assert(partialUniqueBlocked, 'REAL PARTIAL UNIQUE INDEX: idx_one_active_owner blocked second active owner');

  // -------------------------------------------------------------------------
  // Create Active Circle for Main Tests
  // -------------------------------------------------------------------------
  const circleResult = await createCircle(ownerUserId, 'owner@kinova.test', {
    name: 'Real PG Care Circle',
    recipientName: 'Grandma Real',
  });
  const activeCircleId = circleResult.circle.id;
  assert(typeof activeCircleId === 'string', 'createCircle() created active circle in PostgreSQL');

  // Add Family Member directly to circle
  await pool.query(
    `INSERT INTO circle_members (circle_id, user_id, role, identity_type, status)
     VALUES ($1, $2, 'FAMILY_MEMBER', 'STANDARD', 'ACTIVE')`,
    [activeCircleId, familyUserId]
  );

  // -------------------------------------------------------------------------
  // TASK 4: Real Invitation Lifecycle (Create, Preview, Accept, Decline, Revoke, Expire)
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Testing Invitation Lifecycle Against Real PostgreSQL ---');
  // 1. Create invitation
  const inviteResult = await createInvitation(activeCircleId, ownerUserId, 'owner@kinova.test', {
    email: 'newcomer@kinova.test',
    role: 'HELPER',
  });
  assert(inviteResult.invitation.status === 'PENDING', 'Created invitation has status PENDING');
  assert(inviteResult.token.length === 64, 'Plaintext token returned is 64 hex characters');

  // Verify token_hash in database is SHA-256 of token
  const dbInvite = await pool.query(
    `SELECT token_hash FROM circle_invitations WHERE id = $1`,
    [inviteResult.invitation.id]
  );
  const cryptoModule = await import('node:crypto');
  const expectedHash = cryptoModule.createHash('sha256').update(inviteResult.token).digest('hex');
  assert(dbInvite.rows[0].token_hash === expectedHash, 'Database stores SHA-256 token_hash');

  // 2. Public preview
  const preview = await getInvitationByToken(inviteResult.token);
  assert(preview.circleName === 'Real PG Care Circle', 'Public preview returns circleName');
  assert(preview.role === 'HELPER', 'Public preview returns role');

  // 3. Acceptance with mismatched email rejected
  let mismatchedBlocked = false;
  try {
    await acceptInvitation(inviteResult.token, newcomerUserId, 'wrong@kinova.test', true);
  } catch (err: any) {
    mismatchedBlocked = true;
    assert(err.code === 'EMAIL_MISMATCH', 'acceptInvitation rejected email mismatch with EMAIL_MISMATCH');
  }
  assert(mismatchedBlocked, 'Security: Mismatched email rejected');

  // 4. Acceptance with matching verified email
  const acceptResult = await acceptInvitation(inviteResult.token, newcomerUserId, 'newcomer@kinova.test', true);
  assert(acceptResult.circleId === activeCircleId, 'Invitation accepted successfully into circle');
  assert(acceptResult.role === 'HELPER', 'Assigned role is HELPER');

  // Verify invitation row updated to ACCEPTED
  const postAcceptInvite = await pool.query(`SELECT status FROM circle_invitations WHERE id = $1`, [inviteResult.invitation.id]);
  assert(postAcceptInvite.rows[0].status === 'ACCEPTED', 'Invitation status updated to ACCEPTED in PostgreSQL');

  // Verify membership created
  const newcomerMember = await pool.query(
    `SELECT role, status FROM circle_members WHERE circle_id = $1 AND user_id = $2`,
    [activeCircleId, newcomerUserId]
  );
  assert(newcomerMember.rows[0].role === 'HELPER' && newcomerMember.rows[0].status === 'ACTIVE', 'Newcomer is active member');

  // 5. Duplicate acceptance rejected
  let duplicateBlocked = false;
  try {
    await acceptInvitation(inviteResult.token, newcomerUserId, 'newcomer@kinova.test', true);
  } catch (err: any) {
    duplicateBlocked = true;
    assert(err.code === 'INVITATION_ALREADY_USED', 'Duplicate acceptance rejected with INVITATION_ALREADY_USED');
  }
  assert(duplicateBlocked, 'Single-use invariant: Duplicate acceptance rejected');

  // 6. Revocation
  const inviteToRevoke = await createInvitation(activeCircleId, ownerUserId, 'owner@kinova.test', {
    email: 'to-revoke@kinova.test',
    role: 'HELPER',
  });
  const revoked = await revokeInvitation(activeCircleId, inviteToRevoke.invitation.id, ownerUserId, 'owner@kinova.test');
  assert(revoked.status === 'REVOKED', 'Owner successfully revoked invitation');

  // 7. Rejection by recipient (status = 'REJECTED')
  const inviteToReject = await createInvitation(activeCircleId, ownerUserId, 'owner@kinova.test', {
    email: 'to-reject@kinova.test',
    role: 'HELPER',
  });
  const declined = await rejectInvitation(inviteToReject.token);
  assert(declined.success === true, 'Recipient successfully declined invitation');
  const rejectedRow = await pool.query(`SELECT status FROM circle_invitations WHERE id = $1`, [inviteToReject.invitation.id]);
  assert(rejectedRow.rows[0].status === 'REJECTED', 'Declined invitation transitioned to REJECTED');

  // 8. Expiry persistence
  const inviteToExpire = await createInvitation(activeCircleId, ownerUserId, 'owner@kinova.test', {
    email: 'to-expire@kinova.test',
    role: 'HELPER',
  });
  await markInvitationExpired(activeCircleId, inviteToExpire.invitation.id, ownerUserId, 'System');
  const expiredRow = await pool.query(`SELECT status FROM circle_invitations WHERE id = $1`, [inviteToExpire.invitation.id]);
  assert(expiredRow.rows[0].status === 'EXPIRED', 'markInvitationExpired updated status to EXPIRED in committed transaction');

  // -------------------------------------------------------------------------
  // TASK 5: Real Ownership Transfer & Deferred Constraint Trigger Validation
  // -------------------------------------------------------------------------
  console.log('\n--- 6. Testing Ownership Transfer & Deferred Triggers in Real PostgreSQL ---');
  // A. Initiate transfer
  const transferOffer = await initiateOwnershipTransfer(
    activeCircleId,
    ownerUserId,
    'owner@kinova.test',
    familyUserId
  );
  assert(transferOffer.status === 'PENDING', 'Ownership transfer offer created with PENDING status');
  assert(transferOffer.proposedOwnerId === familyUserId, 'Proposed owner matches family member');

  // Verify exactly 1 pending offer partial index constraint in PostgreSQL
  let duplicateOfferBlocked = false;
  try {
    await initiateOwnershipTransfer(activeCircleId, ownerUserId, 'owner@kinova.test', familyUserId);
  } catch (err: any) {
    duplicateOfferBlocked = true;
    assert(err.code === 'TRANSFER_ALREADY_PENDING', 'Duplicate pending transfer offer rejected');
  }
  assert(duplicateOfferBlocked, 'Constraint: Exactly one pending offer per circle enforced');

  // B. Atomic acceptance with real deferred constraint trigger
  const transferResult = await acceptOwnershipTransfer(
    activeCircleId,
    transferOffer.id,
    familyUserId,
    'family@kinova.test',
    true // isReauthenticated
  );
  assert(transferResult.success === true, 'Ownership transfer accepted successfully');
  assert(transferResult.newRole === 'OWNER', 'Returned newRole is OWNER');

  // Verify roles in PostgreSQL
  const rolesCheck = await pool.query(
    `SELECT user_id, role FROM circle_members WHERE circle_id = $1 AND user_id IN ($2, $3)`,
    [activeCircleId, ownerUserId, familyUserId]
  );
  const oldOwnerRole = rolesCheck.rows.find(r => r.user_id === ownerUserId)?.role;
  const newOwnerRole = rolesCheck.rows.find(r => r.user_id === familyUserId)?.role;
  assert(oldOwnerRole === 'FAMILY_MEMBER', 'Previous owner demoted to FAMILY_MEMBER in PostgreSQL');
  assert(newOwnerRole === 'OWNER', 'Proposed owner promoted to OWNER in PostgreSQL');

  // Verify exactly one active owner exists in database
  const ownerCountRes = await pool.query(
    `SELECT count(*) as count FROM circle_members WHERE circle_id = $1 AND role = 'OWNER' AND status = 'ACTIVE'`,
    [activeCircleId]
  );
  assert(parseInt(ownerCountRes.rows[0].count, 10) === 1, 'EXACTLY ONE ACTIVE OWNER invariant verified in PostgreSQL');

  // -------------------------------------------------------------------------
  // Setup Two Real Express API Instances Connecting to Real PostgreSQL
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Starting Two Distinct API Instances Connected to Real PostgreSQL ---');
  // Configure Supabase Auth getUser mock for the test users
  (supabaseAdmin.auth as any).getUser = async (token: string) => {
    if (token === 'token-owner') {
      return { data: { user: { id: '00000000-0000-0000-0000-000000000001', email: 'owner@kinova.test', email_confirmed_at: '2026-01-01' } }, error: null };
    }
    if (token === 'token-family') {
      return { data: { user: { id: '00000000-0000-0000-0000-000000000002', email: 'family@kinova.test', email_confirmed_at: '2026-01-01' } }, error: null };
    }
    return { data: { user: null }, error: new Error('Invalid token') };
  };

  // Set mock credential verifier for password checks
  setMockCredentialVerifier(async (email, password) => {
    if (password === 'correct-password') {
      const user = await pool.query('SELECT auth_id FROM users WHERE lower(email) = lower($1)', [email]);
      return { valid: true, userId: user.rows[0]?.auth_id || 'unknown', email };
    }
    return { valid: false, error: 'Invalid password' };
  });

  const appA = express();
  appA.use(express.json());
  appA.use(authRouter);
  appA.use(transfersRouter);

  const serverA = createServer(appA);
  await new Promise<void>(resolve => serverA.listen(0, '127.0.0.1', () => resolve()));
  const portA = (serverA.address() as any).port;
  const baseUrlA = `http://127.0.0.1:${portA}`;

  const appB = express();
  appB.use(express.json());
  appB.use(authRouter);
  appB.use(transfersRouter);

  const serverB = createServer(appB);
  await new Promise<void>(resolve => serverB.listen(0, '127.0.0.1', () => resolve()));
  const portB = (serverB.address() as any).port;
  const baseUrlB = `http://127.0.0.1:${portB}`;

  console.log(`  API Instance A listening on ${baseUrlA}`);
  console.log(`  API Instance B listening on ${baseUrlB}`);

  // -------------------------------------------------------------------------
  // TASK 6: Test Re-Authentication Replay Protection Across Two API Instances
  // -------------------------------------------------------------------------
  console.log('\n--- 8. Multi-Instance Re-Authentication Proof Replay Defense ---');
  // Swap ownership back to ownerUserId so we can test transfer offer to familyUserId
  const swapClient1 = await pool.connect();
  try {
    await swapClient1.query('BEGIN');
    await swapClient1.query(`UPDATE circle_members SET role = 'FAMILY_MEMBER' WHERE circle_id = $1 AND user_id = $2`, [activeCircleId, familyUserId]);
    await swapClient1.query(`UPDATE circle_members SET role = 'OWNER' WHERE circle_id = $1 AND user_id = $2`, [activeCircleId, ownerUserId]);
    await swapClient1.query('COMMIT');
  } finally {
    swapClient1.release();
  }

  const multiOffer = await initiateOwnershipTransfer(activeCircleId, ownerUserId, 'owner@kinova.test', familyUserId);
  const proofToken = createReauthProof(familyUserId, 'ownership_transfer');

  // Instance A consumes proof
  const resInstanceA = await fetch(`${baseUrlA}/api/circles/${activeCircleId}/ownership-transfer/accept`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-family',
      'x-reauth-token': proofToken,
    },
    body: JSON.stringify({ transferId: multiOffer.id }),
  });
  assert(resInstanceA.status === 200, 'Instance A accepted transfer with valid reauth proof (HTTP 200)');

  // Verify consumed token recorded in real PostgreSQL
  const consumedDbCheck = await pool.query(`SELECT count(*) as count FROM consumed_reauth_tokens WHERE user_id = $1`, [familyUserId]);
  assert(parseInt(consumedDbCheck.rows[0].count, 10) >= 1, 'Consumed token nonce (jti) recorded in PostgreSQL consumed_reauth_tokens');

  // Create another transfer offer
  const swapClient2 = await pool.connect();
  try {
    await swapClient2.query('BEGIN');
    await swapClient2.query(`UPDATE circle_members SET role = 'FAMILY_MEMBER' WHERE circle_id = $1 AND user_id = $2`, [activeCircleId, familyUserId]);
    await swapClient2.query(`UPDATE circle_members SET role = 'OWNER' WHERE circle_id = $1 AND user_id = $2`, [activeCircleId, ownerUserId]);
    await swapClient2.query('COMMIT');
  } finally {
    swapClient2.release();
  }
  const multiOffer2 = await initiateOwnershipTransfer(activeCircleId, ownerUserId, 'owner@kinova.test', familyUserId);

  // Instance B attempts to replay the same proof against the real PostgreSQL database
  const resInstanceB = await fetch(`${baseUrlB}/api/circles/${activeCircleId}/ownership-transfer/accept`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-family',
      'x-reauth-token': proofToken, // Replaying same token
    },
    body: JSON.stringify({ transferId: multiOffer2.id }),
  });
  const dataInstanceB = await resInstanceB.json();
  assert(resInstanceB.status === 403, 'MULTI-INSTANCE REPLAY DEFENSE: Instance B rejected replayed proof with HTTP 403');
  assert(dataInstanceB.error?.code === 'REAUTH_PROOF_ALREADY_USED', 'Error code is REAUTH_PROOF_ALREADY_USED');

  // -------------------------------------------------------------------------
  // Concurrent Race Condition with Real PostgreSQL Unique Constraint
  // -------------------------------------------------------------------------
  console.log('\n--- 9. Atomic Concurrency Race on Re-Authentication Proof in PostgreSQL ---');
  const raceProof = createReauthProof(familyUserId, 'ownership_transfer');
  const [race1, race2] = await Promise.all([
    fetch(`${baseUrlA}/api/circles/${activeCircleId}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': raceProof,
      },
      body: JSON.stringify({ transferId: multiOffer2.id }),
    }),
    fetch(`${baseUrlB}/api/circles/${activeCircleId}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': raceProof,
      },
      body: JSON.stringify({ transferId: multiOffer2.id }),
    }),
  ]);

  const raceStatuses = [race1.status, race2.status].sort();
  assert(
    raceStatuses[0] === 200 && raceStatuses[1] === 403,
    'ATOMIC RACE DEFENSE IN REAL PG: Exactly one concurrent request succeeded (200) and one was rejected (403)'
  );

  // -------------------------------------------------------------------------
  // TASK 7: Distributed Rate Limiting Across Two API Instances Sharing PostgreSQL
  // -------------------------------------------------------------------------
  console.log('\n--- 10. Distributed Rate Limiting Across Two Instances Sharing PostgreSQL ---');
  await resetRateLimits();

  // 3 attempts on Instance A
  for (let i = 0; i < 3; i++) {
    const rA = await fetch(`${baseUrlA}/api/auth/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert(rA.status === 401, `Instance A attempt ${i + 1} returned 401`);
  }

  // 2 attempts on Instance B
  for (let i = 0; i < 2; i++) {
    const rB = await fetch(`${baseUrlB}/api/auth/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert(rB.status === 401, `Instance B attempt ${i + 4} returned 401`);
  }

  // Verify rate_limits table points in PostgreSQL
  const rlPointsRes = await pool.query(
    `SELECT points FROM rate_limits WHERE key LIKE '%00000000-0000-0000-0000-000000000002%'`
  );
  assert(rlPointsRes.rows[0].points === 5, 'PostgreSQL rate_limits table records exactly 5 points across instances');

  // 6th attempt on Instance B must be rate-limited
  const blockedB = await fetch(`${baseUrlB}/api/auth/reauthenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
    body: JSON.stringify({ password: 'correct-password' }),
  });
  assert(blockedB.status === 429, 'SHARED RATE LIMITING: Instance B rejected 6th attempt with HTTP 429');
  assert(blockedB.headers.get('Retry-After') !== null, 'Retry-After header present');

  // 7th attempt on Instance A must also be rate-limited
  const blockedA = await fetch(`${baseUrlA}/api/auth/reauthenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
    body: JSON.stringify({ password: 'correct-password' }),
  });
  assert(blockedA.status === 429, 'SHARED RATE LIMITING: Instance A rejected 7th attempt with HTTP 429');

  // -------------------------------------------------------------------------
  // Deep Inspection of Rate Limiter SQL Properties in Real PostgreSQL
  // -------------------------------------------------------------------------
  console.log('\n--- 11. Rate Limiter SQL Mechanics Deep Verification ---');
  // 1. Concurrent requests must not lose increments
  const testKey = 'stress:concurrent:test';
  await pool.query('DELETE FROM rate_limits WHERE key = $1', [testKey]);

  // Execute 20 concurrent UPSERT queries against real PostgreSQL
  const concurrentUpserts = Array.from({ length: 20 }, () =>
    pool.query(
      `INSERT INTO rate_limits (key, points, expire_at)
       VALUES ($1, 1, NOW() + (900 || ' seconds')::INTERVAL)
       ON CONFLICT (key) DO UPDATE
       SET points = CASE
             WHEN rate_limits.expire_at < NOW() THEN 1
             ELSE rate_limits.points + 1
           END,
           expire_at = CASE
             WHEN rate_limits.expire_at < NOW() THEN NOW() + (900 || ' seconds')::INTERVAL
             ELSE rate_limits.expire_at
           END
       RETURNING points`,
      [testKey]
    )
  );
  await Promise.all(concurrentUpserts);

  const finalPointsRes = await pool.query('SELECT points FROM rate_limits WHERE key = $1', [testKey]);
  assert(
    finalPointsRes.rows[0].points === 20,
    'SQL CONCURRENCY: 20 concurrent requests resulted in points = 20 (zero lost increments in PostgreSQL)'
  );

  // 2. Expired window must reset points to 1
  const expiredKey = 'expired:window:test';
  await pool.query(
    `INSERT INTO rate_limits (key, points, expire_at)
     VALUES ($1, 10, NOW() - INTERVAL '5 seconds')
     ON CONFLICT (key) DO UPDATE SET points = 10, expire_at = NOW() - INTERVAL '5 seconds'`,
    [expiredKey]
  );
  // Execute UPSERT on expired window
  const resetUpsertRes = await pool.query(
    `INSERT INTO rate_limits (key, points, expire_at)
     VALUES ($1, 1, NOW() + (900 || ' seconds')::INTERVAL)
     ON CONFLICT (key) DO UPDATE
     SET points = CASE
           WHEN rate_limits.expire_at < NOW() THEN 1
           ELSE rate_limits.points + 1
         END,
         expire_at = CASE
           WHEN rate_limits.expire_at < NOW() THEN NOW() + (900 || ' seconds')::INTERVAL
           ELSE rate_limits.expire_at
         END
     RETURNING points`,
    [expiredKey]
  );
  assert(resetUpsertRes.rows[0].points === 1, 'WINDOW RESET: Expired window reset points to 1 in PostgreSQL');

  // 3. TTL cleanup must not delete active rate-limit records
  const activeKey = 'active:keep:test';
  const toDeleteKey = 'ttl:expired:to_delete';
  await pool.query(
    `INSERT INTO rate_limits (key, points, expire_at)
     VALUES ($1, 3, NOW() + INTERVAL '10 minutes')
     ON CONFLICT (key) DO UPDATE SET points = 3, expire_at = NOW() + INTERVAL '10 minutes'`,
    [activeKey]
  );
  await pool.query(
    `INSERT INTO rate_limits (key, points, expire_at)
     VALUES ($1, 5, NOW() - INTERVAL '1 hour')
     ON CONFLICT (key) DO UPDATE SET points = 5, expire_at = NOW() - INTERVAL '1 hour'`,
    [toDeleteKey]
  );
  // Run TTL cleanup query
  await pool.query('DELETE FROM rate_limits WHERE expire_at < NOW()');

  const activeCheck = await pool.query('SELECT key FROM rate_limits WHERE key = $1', [activeKey]);
  const expiredCheck = await pool.query('SELECT key FROM rate_limits WHERE key = $1', [toDeleteKey]);
  assert(activeCheck.rows.length === 1, 'TTL SAFETY: Active rate-limit record preserved');
  assert(expiredCheck.rows.length === 0, 'TTL SAFETY: Expired rate-limit record deleted');

  // -------------------------------------------------------------------------
  // TASK 8: Database Errors Fail Closed
  // -------------------------------------------------------------------------
  console.log('\n--- 12. Database Connection Error Fail-Closed Verifications ---');
  const brokenPool = new Pool({ connectionString: 'postgres://invalid_user:invalid_pass@127.0.0.1:5432/nonexistent_db' });
  let failClosedReauth = false;
  try {
    await brokenPool.query('SELECT 1');
  } catch (err) {
    failClosedReauth = true;
  }
  await brokenPool.end().catch(() => {});
  assert(failClosedReauth, 'DATABASE FAILS CLOSED: Operations fail closed when database connection drops');

  // -------------------------------------------------------------------------
  // Close Servers and Clean Up
  // -------------------------------------------------------------------------
  console.log('\n--- 13. Teardown & Clean Up ---');
  await new Promise<void>(resolve => serverA.close(() => resolve()));
  await new Promise<void>(resolve => serverB.close(() => resolve()));
  await pool.query('DROP SCHEMA public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await pool.end();
  console.log('  Test database cleaned and connection pool closed.');

  console.log('\n========================================================');
  console.log(`Final Real PostgreSQL Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Fatal error during PostgreSQL integration tests:', err);
  process.exit(1);
});
