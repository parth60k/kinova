/**
 * API Member Management, Invitations & Ownership Transfer Test Suite (Phase 2 — Step 4)
 *
 * Exercises the REAL implementations of:
 * - apps/api/src/services/memberService.ts (updateMemberRole, removeMember)
 * - apps/api/src/services/invitationService.ts (createInvitation, getPendingInvitations, revokeInvitation, getInvitationByToken, acceptInvitation, rejectInvitation)
 * - apps/api/src/services/transferService.ts (initiateOwnershipTransfer, acceptOwnershipTransfer, rejectOwnershipTransfer, cancelOwnershipTransfer)
 * - apps/api/src/services/reauthService.ts (createReauthProof, verifyAndConsumeReauthProof, getSigningKey)
 * - apps/api/src/services/authService.ts (verifyUserCredentials, setMockCredentialVerifier)
 * - apps/api/src/middleware/rateLimit.ts (createRateLimiter, resetRateLimits)
 * - apps/api/src/routes/auth.ts (POST /api/auth/reauthenticate)
 * - apps/api/src/routes/members.ts (Express routes for /api/circles/:circleId/members)
 * - apps/api/src/routes/invitations.ts (Express routes for /api/circles/:circleId/invitations and /api/invitations)
 * - apps/api/src/routes/transfers.ts (Express routes for /api/circles/:circleId/ownership-transfer)
 *
 * Verifies Security Remediations:
 * - Shared atomic database-backed replay protection (consumed_reauth_tokens table)
 * - Cross-instance and restart replay attack defense
 * - Simultaneous parallel proof consumption race condition defense
 * - Re-authentication rate limiting (5 attempts per 15 min, HTTP 429)
 * - Ephemeral Supabase client credential verification (zero shared session mutation)
 * - Fail-closed HMAC key validation (minimum 32 characters, no fallback)
 * - Invitation verified email ownership and normalized case-insensitive comparison
 * - Lock hierarchy and persistence of expiration states across rollbacks
 * - Distinct public rejection (REJECTED) vs owner revocation (REVOKED)
 * - Data minimization in public preview and audit logs
 */

import express from 'express';
import { createServer, type Server } from 'node:http';
import crypto from 'node:crypto';
import { pool } from '../apps/api/src/db/client.js';
import { supabaseAdmin } from '../apps/api/src/middleware/auth.js';
import { resetRateLimits } from '../apps/api/src/middleware/rateLimit.js';
import { setMockCredentialVerifier } from '../apps/api/src/services/authService.js';
import authRouter from '../apps/api/src/routes/auth.js';
import circlesRouter from '../apps/api/src/routes/circles.js';
import membersRouter from '../apps/api/src/routes/members.js';
import invitationsRouter from '../apps/api/src/routes/invitations.js';
import transfersRouter from '../apps/api/src/routes/transfers.js';
import { updateMemberRole, removeMember } from '../apps/api/src/services/memberService.js';
import { initiateOwnershipTransfer, acceptOwnershipTransfer, cancelOwnershipTransfer } from '../apps/api/src/services/transferService.js';
import { createReauthProof, verifyAndConsumeReauthProof, getSigningKey } from '../apps/api/src/services/reauthService.js';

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
console.log('Kinova Phase 2 Step 4: Final Security Audit & Verification');
console.log('========================================================\n');

// ---------------------------------------------------------------------------
// UUID Constants for Mock Entities (valid UUID v4 format)
// ---------------------------------------------------------------------------
const CIRCLE_ACTIVE_ID = '11111111-1111-4111-8111-111111111111';
const CIRCLE_CLOSED_ID = '22222222-2222-4222-8222-222222222222';

const USER_OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_FAMILY_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_HELPER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER_RECIPIENT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const USER_STRANGER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const USER_REMOVED_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const USER_NEWCOMER_ID = '10101010-1010-4010-8010-101010101010';
const USER_UNVERIFIED_ID = '20202020-2020-4020-8020-202020202020';

const MEMBER_OWNER_ID = '33333333-3333-4333-8333-333333333331';
const MEMBER_FAMILY_ID = '33333333-3333-4333-8333-333333333332';
const MEMBER_HELPER_ID = '33333333-3333-4333-8333-333333333333';
const MEMBER_RECIPIENT_ID = '33333333-3333-4333-8333-333333333334';
const MEMBER_WHATSAPP_ID = '33333333-3333-4333-8333-333333333335';
const MEMBER_REMOVED_ID = '33333333-3333-4333-8333-333333333336';
const MEMBER_CLOSED_OWNER_ID = '33333333-3333-4333-8333-333333333337';

const INVITATION_TO_REVOKE_ID = '44444444-4444-4444-8444-444444444441';
const INVITATION_TO_DECLINE_ID = '44444444-4444-4444-8444-444444444442';
const INVITATION_EXPIRED_ID = '44444444-4444-4444-8444-444444444443';

const OFFER_EXPIRED_72H_ID = '55555555-5555-4555-8555-555555555551';

// ---------------------------------------------------------------------------
// In-Memory Controlled Database State & Mock Setup
// ---------------------------------------------------------------------------
interface MockUser {
  id: string;
  auth_id: string;
  email: string | null;
  display_name: string | null;
  created_at: Date;
  updated_at: Date;
}

interface MockCircle {
  id: string;
  name: string;
  recipient_name: string;
  status: 'ACTIVE' | 'CLOSED';
  created_at: Date;
  updated_at: Date;
}

interface MockCircleMember {
  id: string;
  circle_id: string;
  user_id: string | null;
  role: 'OWNER' | 'FAMILY_MEMBER' | 'HELPER' | 'RECIPIENT';
  identity_type: 'STANDARD' | 'WHATSAPP_ONLY';
  phone_number?: string | null;
  display_name: string | null;
  status: 'ACTIVE' | 'REMOVED';
  joined_at: Date;
  updated_at: Date;
}

interface MockInvitation {
  id: string;
  circle_id: string;
  email: string;
  role: 'FAMILY_MEMBER' | 'HELPER' | 'RECIPIENT';
  token_hash: string;
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'REJECTED';
  invited_by: string;
  expires_at: Date;
  created_at: Date;
}

interface MockTransferOffer {
  id: string;
  circle_id: string;
  current_owner_id: string;
  proposed_owner_id: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

interface MockAuditLog {
  id: string;
  circle_id: string;
  actor_id: string | null;
  actor_label: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: any;
  created_at: Date;
}

interface MockConsumedToken {
  jti: string;
  user_id: string;
  purpose: string;
  expires_at: Date;
  consumed_at: Date;
}

interface MockRateLimit {
  key: string;
  points: number;
  expire_at: Date;
}

const mockState = {
  users: [] as MockUser[],
  circles: [] as MockCircle[],
  members: [] as MockCircleMember[],
  invitations: [] as MockInvitation[],
  transferOffers: [] as MockTransferOffer[],
  auditLogs: [] as MockAuditLog[],
  consumedTokens: [] as MockConsumedToken[],
  rateLimits: new Map<string, MockRateLimit>(),
  failAuditInsert: false,
  failReauthDb: false,
  failRateLimitDb: false,
};

function resetMockDb() {
  mockState.failAuditInsert = false;
  mockState.failReauthDb = false;
  mockState.failRateLimitDb = false;
  mockState.consumedTokens = [];
  mockState.rateLimits.clear();
  resetRateLimits();

  mockState.users = [
    { id: USER_OWNER_ID, auth_id: 'auth-owner', email: 'owner@kinova.test', display_name: 'Alice Owner', created_at: new Date(), updated_at: new Date() },
    { id: USER_FAMILY_ID, auth_id: 'auth-family', email: 'family@kinova.test', display_name: 'Bob Family', created_at: new Date(), updated_at: new Date() },
    { id: USER_HELPER_ID, auth_id: 'auth-helper', email: 'helper@kinova.test', display_name: 'Charlie Nurse', created_at: new Date(), updated_at: new Date() },
    { id: USER_RECIPIENT_ID, auth_id: 'auth-recipient', email: 'recipient@kinova.test', display_name: 'Margaret Grandma', created_at: new Date(), updated_at: new Date() },
    { id: USER_STRANGER_ID, auth_id: 'auth-stranger', email: 'stranger@kinova.test', display_name: 'David Stranger', created_at: new Date(), updated_at: new Date() },
    { id: USER_REMOVED_ID, auth_id: 'auth-removed', email: 'removed@kinova.test', display_name: 'Eve Removed', created_at: new Date(), updated_at: new Date() },
    { id: USER_NEWCOMER_ID, auth_id: 'auth-newcomer', email: 'newcomer@kinova.test', display_name: 'Newcomer Frank', created_at: new Date(), updated_at: new Date() },
    { id: USER_UNVERIFIED_ID, auth_id: 'auth-unverified', email: 'newcomer@kinova.test', display_name: 'Unverified Frank', created_at: new Date(), updated_at: new Date() },
  ];

  mockState.circles = [
    { id: CIRCLE_ACTIVE_ID, name: 'Grandma Margaret Care', recipient_name: 'Margaret', status: 'ACTIVE', created_at: new Date(), updated_at: new Date() },
    { id: CIRCLE_CLOSED_ID, name: 'Closed Care Circle', recipient_name: 'Arthur', status: 'CLOSED', created_at: new Date(), updated_at: new Date() },
  ];

  mockState.members = [
    { id: MEMBER_OWNER_ID, circle_id: CIRCLE_ACTIVE_ID, user_id: USER_OWNER_ID, role: 'OWNER', identity_type: 'STANDARD', display_name: 'Alice Owner', status: 'ACTIVE', joined_at: new Date('2026-01-01'), updated_at: new Date() },
    { id: MEMBER_FAMILY_ID, circle_id: CIRCLE_ACTIVE_ID, user_id: USER_FAMILY_ID, role: 'FAMILY_MEMBER', identity_type: 'STANDARD', display_name: 'Bob Family', status: 'ACTIVE', joined_at: new Date('2026-01-02'), updated_at: new Date() },
    { id: MEMBER_HELPER_ID, circle_id: CIRCLE_ACTIVE_ID, user_id: USER_HELPER_ID, role: 'HELPER', identity_type: 'STANDARD', display_name: 'Charlie Nurse', status: 'ACTIVE', joined_at: new Date('2026-01-03'), updated_at: new Date() },
    { id: MEMBER_RECIPIENT_ID, circle_id: CIRCLE_ACTIVE_ID, user_id: USER_RECIPIENT_ID, role: 'RECIPIENT', identity_type: 'STANDARD', display_name: 'Margaret Grandma', status: 'ACTIVE', joined_at: new Date('2026-01-04'), updated_at: new Date() },
    { id: MEMBER_WHATSAPP_ID, circle_id: CIRCLE_ACTIVE_ID, user_id: null, role: 'HELPER', identity_type: 'WHATSAPP_ONLY', display_name: 'WhatsApp Driver', status: 'ACTIVE', joined_at: new Date('2026-01-05'), updated_at: new Date() },
    { id: MEMBER_REMOVED_ID, circle_id: CIRCLE_ACTIVE_ID, user_id: USER_REMOVED_ID, role: 'HELPER', identity_type: 'STANDARD', display_name: 'Eve Removed', status: 'REMOVED', joined_at: new Date('2026-01-06'), updated_at: new Date() },
    { id: MEMBER_CLOSED_OWNER_ID, circle_id: CIRCLE_CLOSED_ID, user_id: USER_OWNER_ID, role: 'OWNER', identity_type: 'STANDARD', display_name: 'Alice Owner', status: 'ACTIVE', joined_at: new Date('2026-01-01'), updated_at: new Date() },
  ];

  mockState.invitations = [];
  mockState.transferOffers = [];
  mockState.auditLogs = [];
}

// ---------------------------------------------------------------------------
// Controlled Database Mock Execution Handler
// ---------------------------------------------------------------------------
function executeMockSql(queryText: string, params: any[] = []): { rows: any[]; rowCount: number } {
  const q = queryText.replace(/\s+/g, ' ').trim();

  // Simulated database connection failure for fail-closed tests
  if (mockState.failReauthDb && q.includes('consumed_reauth_tokens')) {
    throw new Error('Simulated database connection failure on consumed_reauth_tokens');
  }
  if (mockState.failRateLimitDb && q.includes('rate_limits')) {
    throw new Error('Simulated database connection failure on rate_limits');
  }

  // Rate limits atomic INSERT with ON CONFLICT DO UPDATE
  if (q.startsWith('INSERT INTO rate_limits')) {
    const [key, windowSeconds] = params;
    const now = Date.now();
    let entry = mockState.rateLimits.get(key);
    if (!entry || entry.expire_at.getTime() < now) {
      entry = { key, points: 1, expire_at: new Date(now + windowSeconds * 1000) };
      mockState.rateLimits.set(key, entry);
    } else {
      entry.points += 1;
    }
    return {
      rows: [{ points: entry.points, expire_at: entry.expire_at.toISOString() }],
      rowCount: 1,
    };
  }

  // Rate limits cleanup
  if (q.startsWith('DELETE FROM rate_limits')) {
    mockState.rateLimits.clear();
    return { rows: [], rowCount: 1 };
  }

  // Consumed reauth tokens atomic INSERT with ON CONFLICT DO NOTHING
  if (q.startsWith('INSERT INTO consumed_reauth_tokens')) {
    const [jti, userId, purpose, expiresAt] = params;
    const existing = mockState.consumedTokens.find(t => t.jti === jti);
    if (existing) {
      // Conflict! Row not inserted
      return { rows: [], rowCount: 0 };
    }
    const record: MockConsumedToken = {
      jti,
      user_id: userId,
      purpose,
      expires_at: new Date(expiresAt),
      consumed_at: new Date(),
    };
    mockState.consumedTokens.push(record);
    return { rows: [{ jti }], rowCount: 1 };
  }

  // Consumed reauth tokens cleanup
  if (q.startsWith('DELETE FROM consumed_reauth_tokens')) {
    const now = Date.now();
    mockState.consumedTokens = mockState.consumedTokens.filter(t => t.expires_at.getTime() >= now);
    return { rows: [], rowCount: 1 };
  }

  // Users lookup
  if (q.includes('FROM users WHERE auth_id = $1')) {
    const user = mockState.users.find(u => u.auth_id === params[0]);
    return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
  }
  if (q.includes('FROM users WHERE id = $1')) {
    const user = mockState.users.find(u => u.id === params[0]);
    return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
  }

  // Users insert
  if (q.startsWith('INSERT INTO users')) {
    const [authId, email, displayName] = params;
    let user = mockState.users.find(u => u.auth_id === authId);
    if (!user) {
      user = {
        id: crypto.randomUUID(),
        auth_id: authId,
        email: email || null,
        display_name: displayName,
        created_at: new Date(),
        updated_at: new Date(),
      };
      mockState.users.push(user);
    }
    return { rows: [user], rowCount: 1 };
  }

  // Circle select
  if (q.includes('FROM circles WHERE id = $1')) {
    const circle = mockState.circles.find(c => c.id === params[0]);
    return { rows: circle ? [circle] : [], rowCount: circle ? 1 : 0 };
  }

  // Member select (for requireCircleMember)
  if (q.includes("FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'")) {
    const member = mockState.members.find(
      m => m.circle_id === params[0] && m.user_id === params[1] && m.status === 'ACTIVE'
    );
    return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
  }

  // Member select multiple (deterministic sorted lock order for transfer)
  if (q.includes('FROM circle_members WHERE circle_id = $1 AND user_id IN ($2, $3)')) {
    const circleId = params[0];
    const u1 = params[1];
    const u2 = params[2];
    const matched = mockState.members.filter(
      m => m.circle_id === circleId && (m.user_id === u1 || m.user_id === u2)
    );
    return { rows: matched, rowCount: matched.length };
  }

  // Member select by circle_id & user_id (transfer checks)
  if (q.includes('FROM circle_members WHERE circle_id = $1 AND user_id = $2')) {
    const member = mockState.members.find(
      m => m.circle_id === params[0] && m.user_id === params[1]
    );
    return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
  }

  // Member select by id & circle_id (memberService)
  if (q.includes('FROM circle_members WHERE id = $1 AND circle_id = $2')) {
    const member = mockState.members.find(
      m => m.id === params[0] && m.circle_id === params[1]
    );
    return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
  }

  // Check existing active member by email in circle
  if (q.includes("JOIN users u ON u.id = cm.user_id WHERE cm.circle_id = $1 AND lower(u.email) = $2 AND cm.status = 'ACTIVE'")) {
    const circleId = params[0];
    const email = params[1].toLowerCase();
    const found = mockState.members.find(m => {
      if (m.circle_id !== circleId || m.status !== 'ACTIVE' || !m.user_id) return false;
      const u = mockState.users.find(usr => usr.id === m.user_id);
      return u?.email?.toLowerCase() === email;
    });
    return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
  }

  // Check pending invitations by email
  if (q.includes("FROM circle_invitations WHERE circle_id = $1 AND lower(email) = $2 AND status = 'PENDING'")) {
    const invite = mockState.invitations.find(
      i => i.circle_id === params[0] && i.email.toLowerCase() === params[1].toLowerCase() && i.status === 'PENDING'
    );
    return { rows: invite ? [invite] : [], rowCount: invite ? 1 : 0 };
  }

  // Select invitations for circle
  if (q.includes("FROM circle_invitations WHERE circle_id = $1 AND status = 'PENDING'")) {
    const rows = mockState.invitations.filter(i => i.circle_id === params[0] && i.status === 'PENDING');
    return { rows, rowCount: rows.length };
  }

  // Select invitation by id & circle_id
  if (q.includes('FROM circle_invitations WHERE id = $1 AND circle_id = $2')) {
    const invite = mockState.invitations.find(i => i.id === params[0] && i.circle_id === params[1]);
    return { rows: invite ? [invite] : [], rowCount: invite ? 1 : 0 };
  }

  // Select invitation by token_hash
  if (q.includes('FROM circle_invitations WHERE token_hash = $1')) {
    const invite = mockState.invitations.find(i => i.token_hash === params[0]);
    return { rows: invite ? [invite] : [], rowCount: invite ? 1 : 0 };
  }

  // Select invitation joined with circle (getInvitationByToken)
  if (q.includes('FROM circle_invitations ci JOIN circles c ON c.id = ci.circle_id WHERE ci.token_hash = $1')) {
    const invite = mockState.invitations.find(i => i.token_hash === params[0]);
    if (!invite) return { rows: [], rowCount: 0 };
    const circle = mockState.circles.find(c => c.id === invite.circle_id);
    const row = {
      id: invite.id,
      circle_id: invite.circle_id,
      email: invite.email,
      role: invite.role,
      status: invite.status,
      expires_at: invite.expires_at,
      circle_name: circle?.name || '',
      recipient_name: circle?.recipient_name || '',
      circle_status: circle?.status || 'ACTIVE',
    };
    return { rows: [row], rowCount: 1 };
  }

  // Insert invitation
  if (q.startsWith('INSERT INTO circle_invitations')) {
    const [circleId, email, role, tokenHash, invitedBy, expiresAt] = params;
    const inv: MockInvitation = {
      id: crypto.randomUUID(),
      circle_id: circleId,
      email,
      role,
      token_hash: tokenHash,
      status: 'PENDING',
      invited_by: invitedBy,
      expires_at: new Date(expiresAt),
      created_at: new Date(),
    };
    mockState.invitations.push(inv);
    return { rows: [inv], rowCount: 1 };
  }

  // Update circle_invitations status
  if (q.startsWith('UPDATE circle_invitations')) {
    if (q.includes("status = 'EXPIRED'")) {
      const id = params[0];
      const inv = mockState.invitations.find(i => i.id === id);
      if (inv) inv.status = 'EXPIRED';
      return { rows: inv ? [inv] : [], rowCount: inv ? 1 : 0 };
    }
    if (q.includes("status = 'REVOKED'")) {
      const id = params[0];
      const inv = mockState.invitations.find(i => i.id === id);
      if (inv) inv.status = 'REVOKED';
      return { rows: inv ? [inv] : [], rowCount: inv ? 1 : 0 };
    }
    if (q.includes("status = 'REJECTED'")) {
      const id = params[0];
      const inv = mockState.invitations.find(i => i.id === id);
      if (inv) inv.status = 'REJECTED';
      return { rows: inv ? [inv] : [], rowCount: inv ? 1 : 0 };
    }
    if (q.includes("status = 'ACCEPTED'")) {
      const id = params[0];
      const inv = mockState.invitations.find(i => i.id === id);
      if (inv) inv.status = 'ACCEPTED';
      return { rows: inv ? [inv] : [], rowCount: inv ? 1 : 0 };
    }
  }

  // Insert circle_members (acceptance or circle creation)
  if (q.startsWith('INSERT INTO circle_members')) {
    const [circleId, userId, role, identityType, status] = params;
    const member: MockCircleMember = {
      id: crypto.randomUUID(),
      circle_id: circleId,
      user_id: userId,
      role,
      identity_type: identityType || 'STANDARD',
      display_name: 'Member',
      status: status || 'ACTIVE',
      joined_at: new Date(),
      updated_at: new Date(),
    };
    mockState.members.push(member);
    return { rows: [member], rowCount: 1 };
  }

  // Update circle_members (role or status)
  if (q.startsWith('UPDATE circle_members')) {
    if (q.includes('role = $1') && q.includes("WHERE id = $2 AND circle_id = $3 AND status = 'ACTIVE'")) {
      const [newRole, memberId, circleId] = params;
      const member = mockState.members.find(m => m.id === memberId && m.circle_id === circleId && m.status === 'ACTIVE');
      if (member) {
        member.role = newRole;
        member.updated_at = new Date();
      }
      return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
    }
    if (q.includes("SET role = 'FAMILY_MEMBER'") && q.includes('WHERE circle_id = $1 AND user_id = $2')) {
      const [circleId, userId] = params;
      const member = mockState.members.find(m => m.circle_id === circleId && m.user_id === userId);
      if (member) member.role = 'FAMILY_MEMBER';
      return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
    }
    if (q.includes("SET role = 'OWNER'") && q.includes('WHERE circle_id = $1 AND user_id = $2')) {
      const [circleId, userId] = params;
      const member = mockState.members.find(m => m.circle_id === circleId && m.user_id === userId);
      if (member) member.role = 'OWNER';
      return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
    }
    if (q.includes("status = 'REMOVED'") && q.includes('WHERE id = $1 AND circle_id = $2')) {
      const [memberId, circleId] = params;
      const member = mockState.members.find(m => m.id === memberId && m.circle_id === circleId);
      if (member) {
        member.status = 'REMOVED';
        member.updated_at = new Date();
      }
      return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
    }
  }

  // Transfer offers query
  if (q.includes("FROM ownership_transfer_offers WHERE circle_id = $1 AND status = 'PENDING'")) {
    const offer = mockState.transferOffers.find(o => o.circle_id === params[0] && o.status === 'PENDING');
    return { rows: offer ? [offer] : [], rowCount: offer ? 1 : 0 };
  }
  if (q.includes("FROM ownership_transfer_offers WHERE circle_id = $1 AND proposed_owner_id = $2 AND status = 'PENDING'")) {
    const offer = mockState.transferOffers.find(o => o.circle_id === params[0] && o.proposed_owner_id === params[1] && o.status === 'PENDING');
    return { rows: offer ? [offer] : [], rowCount: offer ? 1 : 0 };
  }
  if (q.includes('FROM ownership_transfer_offers WHERE id = $1 AND circle_id = $2')) {
    const offer = mockState.transferOffers.find(o => o.id === params[0] && o.circle_id === params[1]);
    return { rows: offer ? [offer] : [], rowCount: offer ? 1 : 0 };
  }

  // Insert transfer offer
  if (q.startsWith('INSERT INTO ownership_transfer_offers')) {
    const [circleId, currentOwnerId, proposedOwnerId, expiresAt] = params;
    const offer: MockTransferOffer = {
      id: crypto.randomUUID(),
      circle_id: circleId,
      current_owner_id: currentOwnerId,
      proposed_owner_id: proposedOwnerId,
      status: 'PENDING',
      expires_at: new Date(expiresAt),
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockState.transferOffers.push(offer);
    return { rows: [offer], rowCount: 1 };
  }

  // Update transfer offer
  if (q.startsWith('UPDATE ownership_transfer_offers')) {
    const offerId = params[0];
    const offer = mockState.transferOffers.find(o => o.id === offerId);
    if (offer) {
      if (q.includes("status = 'ACCEPTED'")) offer.status = 'ACCEPTED';
      if (q.includes("status = 'REJECTED'")) offer.status = 'REJECTED';
      if (q.includes("status = 'CANCELLED'")) offer.status = 'CANCELLED';
      if (q.includes("status = 'EXPIRED'")) offer.status = 'EXPIRED';
      offer.updated_at = new Date();
    }
    return { rows: offer ? [offer] : [], rowCount: offer ? 1 : 0 };
  }

  // Insert audit log
  if (q.startsWith('INSERT INTO audit_logs')) {
    if (mockState.failAuditInsert) {
      throw new Error('Simulated database error: audit log table failure');
    }

    const circleId = params[0];
    let actorId: string | null = null;
    let actorLabel = 'Unknown';
    let action = 'UNKNOWN';
    let resourceType = 'circle';
    let resourceId: string | null = null;
    let detailsStr: any = null;

    const actionMatch = q.match(/'([A-Z_]+)'\s*,\s*'([a-z_]+)'/);
    if (actionMatch) {
      action = actionMatch[1];
      resourceType = actionMatch[2];
    }

    if (params.length === 7) {
      actorId = params[1];
      actorLabel = params[2];
      action = params[3];
      resourceType = params[4];
      resourceId = params[5];
      detailsStr = params[6];
    } else if (params.length === 5) {
      actorId = params[1];
      actorLabel = params[2];
      resourceId = params[3];
      detailsStr = params[4];
    } else if (params.length === 3) {
      actorId = null;
      actorLabel = 'Recipient';
      resourceId = params[1];
      detailsStr = params[2];
    } else if (params.length === 4) {
      actorId = params[1];
      actorLabel = params[2];
      resourceId = circleId;
      detailsStr = params[3];
    }

    const log: MockAuditLog = {
      id: crypto.randomUUID(),
      circle_id: circleId,
      actor_id: actorId,
      actor_label: actorLabel,
      action,
      resource_type: resourceType,
      resource_id: resourceId,
      details: typeof detailsStr === 'string' ? JSON.parse(detailsStr) : detailsStr,
      created_at: new Date(),
    };
    mockState.auditLogs.push(log);
    return { rows: [log], rowCount: 1 };
  }

  return { rows: [], rowCount: 0 };
}

// Hook pool.query
(pool as any).query = async (text: any, params?: any) => {
  const queryText = typeof text === 'string' ? text : text?.text;
  return executeMockSql(queryText, params);
};

// Hook pool.connect for transactional queries
(pool as any).connect = async () => {
  let inTransaction = false;
  let snapshotCircles: MockCircle[] = [];
  let snapshotMembers: MockCircleMember[] = [];
  let snapshotInvitations: MockInvitation[] = [];
  let snapshotTransferOffers: MockTransferOffer[] = [];
  let snapshotAuditLogs: MockAuditLog[] = [];
  let snapshotConsumedTokens: MockConsumedToken[] = [];

  return {
    query: async (text: any, params?: any) => {
      const q = typeof text === 'string' ? text : text?.text;
      if (q.trim() === 'BEGIN') {
        inTransaction = true;
        snapshotCircles = JSON.parse(JSON.stringify(mockState.circles));
        snapshotMembers = JSON.parse(JSON.stringify(mockState.members));
        snapshotInvitations = JSON.parse(JSON.stringify(mockState.invitations));
        snapshotTransferOffers = JSON.parse(JSON.stringify(mockState.transferOffers));
        snapshotAuditLogs = JSON.parse(JSON.stringify(mockState.auditLogs));
        snapshotConsumedTokens = JSON.parse(JSON.stringify(mockState.consumedTokens));
        return { rows: [], rowCount: 0 };
      }
      if (q.trim() === 'COMMIT') {
        inTransaction = false;
        return { rows: [], rowCount: 0 };
      }
      if (q.trim() === 'ROLLBACK') {
        if (inTransaction) {
          mockState.circles = snapshotCircles;
          mockState.members = snapshotMembers;
          mockState.invitations = snapshotInvitations;
          mockState.transferOffers = snapshotTransferOffers;
          mockState.auditLogs = snapshotAuditLogs;
          mockState.consumedTokens = snapshotConsumedTokens;
          inTransaction = false;
        }
        return { rows: [], rowCount: 0 };
      }
      return executeMockSql(q, params);
    },
    release: () => {},
  };
};

// Mock Supabase Auth getUser for testing
(supabaseAdmin.auth as any).getUser = async (token: string) => {
  if (token === 'token-owner') {
    return {
      data: {
        user: {
          id: 'auth-owner',
          email: 'owner@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-family') {
    return {
      data: {
        user: {
          id: 'auth-family',
          email: 'family@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-helper') {
    return {
      data: {
        user: {
          id: 'auth-helper',
          email: 'helper@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-recipient') {
    return {
      data: {
        user: {
          id: 'auth-recipient',
          email: 'recipient@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-stranger') {
    return {
      data: {
        user: {
          id: 'auth-stranger',
          email: 'stranger@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-removed') {
    return {
      data: {
        user: {
          id: 'auth-removed',
          email: 'removed@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-newcomer') {
    return {
      data: {
        user: {
          id: 'auth-newcomer',
          email: 'newcomer@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00.000Z',
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  if (token === 'token-unverified') {
    return {
      data: {
        user: {
          id: 'auth-unverified',
          email: 'newcomer@kinova.test',
          email_confirmed_at: null, // Unverified email
          last_sign_in_at: new Date().toISOString(),
        },
      },
      error: null,
    };
  }
  return { data: { user: null }, error: new Error('Invalid token') };
};

// Set mock credential verifier for auth endpoint tests
setMockCredentialVerifier(async (email, password) => {
  if (password === 'correct-password') {
    const user = mockState.users.find(u => u.email?.toLowerCase() === email?.toLowerCase());
    return { valid: true, userId: user ? user.auth_id : 'unknown', email };
  }
  return { valid: false, error: 'Invalid login credentials' };
});

// ---------------------------------------------------------------------------
// Setup Express App
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use(authRouter);
app.use(circlesRouter);
app.use(membersRouter);
app.use(invitationsRouter);
app.use(transfersRouter);

let server: Server;
let baseUrl: string;

beforeAllSetup();

async function beforeAllSetup() {
  await new Promise<void>(resolve => {
    server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') {
        baseUrl = `http://127.0.0.1:${address.port}`;
      }
      resolve();
    });
  });

  await runStep4Tests();

  server.close();

  console.log('\n========================================================');
  console.log(`Step 4 Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Test Scenarios Execution
// ---------------------------------------------------------------------------
async function runStep4Tests() {
  resetMockDb();

  // =========================================================================
  // 1. Member Management (Role Updates & Member Removal)
  // =========================================================================
  console.log('--- 1. Member Management (Role Updates & Removal) ---');

  // Non-owner cannot update roles
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_FAMILY_ID}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ role: 'HELPER' }),
    });
    const data = await res.json();
    assert(res.status === 403, 'PATCH /members/:memberId/role by FAMILY_MEMBER denied with 403');
    assert(data.error?.code === 'FORBIDDEN', 'Error code is FORBIDDEN');
  }

  // Cannot promote directly to OWNER (schema rejection)
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_FAMILY_ID}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ role: 'OWNER' }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Direct promotion to OWNER rejected with 400 VALIDATION_ERROR');
    assert(data.error?.code === 'VALIDATION_ERROR', 'Rejection code is VALIDATION_ERROR');
  }

  // Cannot change role of the active Owner
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_OWNER_ID}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ role: 'FAMILY_MEMBER' }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Cannot change role of Owner directly (returns 400 CANNOT_CHANGE_OWNER_ROLE)');
    assert(data.error?.code === 'CANNOT_CHANGE_OWNER_ROLE', 'Error code is CANNOT_CHANGE_OWNER_ROLE');
  }

  // Cannot change role on closed circle
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_CLOSED_ID}/members/${MEMBER_CLOSED_OWNER_ID}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ role: 'HELPER' }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Cannot change member role on closed circle (400 CIRCLE_CLOSED)');
    assert(data.error?.code === 'CIRCLE_CLOSED', 'Error code is CIRCLE_CLOSED');
  }

  // Owner successfully updates member role (FAMILY_MEMBER -> HELPER)
  {
    resetMockDb();
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_FAMILY_ID}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ role: 'HELPER' }),
    });
    const data = await res.json();
    assert(res.status === 200, 'Owner successfully updates member role to HELPER');
    assert(data.data?.role === 'HELPER', 'Updated role in response is HELPER');

    // Check audit log
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'MEMBER_ROLE_CHANGED');
    assert(!!audit, 'Transactional MEMBER_ROLE_CHANGED audit log recorded');
    assert(audit?.details?.newRole === 'HELPER', 'Audit log records new role');
    assert(audit?.details?.oldRole === 'FAMILY_MEMBER', 'Audit log records old role');
  }

  // Member role update rollback on audit log insertion failure
  {
    resetMockDb();
    mockState.failAuditInsert = true;
    let failedFlag = false;
    try {
      await updateMemberRole(CIRCLE_ACTIVE_ID, MEMBER_FAMILY_ID, USER_OWNER_ID, 'owner@kinova.test', 'HELPER');
    } catch (err: any) {
      failedFlag = true;
      assert(err.message.includes('audit log table failure'), 'updateMemberRole threw when audit log failed');
    }
    assert(failedFlag, 'updateMemberRole threw exception on audit failure');
    const member = mockState.members.find(m => m.id === MEMBER_FAMILY_ID)!;
    assert(member.role === 'FAMILY_MEMBER', 'Atomic Rollback: Member role remained FAMILY_MEMBER after audit failure');
    mockState.failAuditInsert = false;
  }

  // Non-owner cannot remove member
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_HELPER_ID}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-family' },
    });
    const data = await res.json();
    assert(res.status === 403, 'DELETE /members/:memberId by FAMILY_MEMBER denied with 403');
    assert(data.error?.code === 'FORBIDDEN', 'Error code is FORBIDDEN');
  }

  // Owner cannot remove themselves
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_OWNER_ID}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-owner' },
    });
    const data = await res.json();
    assert(res.status === 400, 'Owner cannot remove themselves from circle (400 CANNOT_REMOVE_OWNER)');
    assert(data.error?.code === 'CANNOT_REMOVE_OWNER', 'Error code is CANNOT_REMOVE_OWNER');
  }

  // Owner successfully removes a member
  {
    resetMockDb();
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/members/${MEMBER_HELPER_ID}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-owner' },
    });
    const data = await res.json();
    assert(res.status === 200, 'Owner successfully removes member');
    assert(data.data?.status === 'REMOVED', 'Returned status is REMOVED');

    // Immediate access revocation: removed member tries to access circle details
    const accessRes = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}`, {
      headers: { Authorization: 'Bearer token-helper' },
    });
    const accessData = await accessRes.json();
    assert(accessRes.status === 403, 'IMMEDIATE ACCESS REVOCATION: Removed member denied circle access with 403');
    assert(accessData.error?.code === 'NOT_A_CIRCLE_MEMBER', 'Access denial code is NOT_A_CIRCLE_MEMBER');

    // Verify audit log
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'MEMBER_REMOVED');
    assert(!!audit, 'Transactional MEMBER_REMOVED audit log recorded');
    assert(audit?.details?.removedRole === 'HELPER', 'Audit log records removed role');
  }

  // Member removal rollback on audit log insertion failure
  {
    resetMockDb();
    mockState.failAuditInsert = true;
    let failedFlag = false;
    try {
      await removeMember(CIRCLE_ACTIVE_ID, MEMBER_HELPER_ID, USER_OWNER_ID, 'owner@kinova.test');
    } catch (err: any) {
      failedFlag = true;
      assert(err.message.includes('audit log table failure'), 'removeMember threw when audit log failed');
    }
    assert(failedFlag, 'removeMember threw exception on audit failure');
    const member = mockState.members.find(m => m.id === MEMBER_HELPER_ID)!;
    assert(member.status === 'ACTIVE', 'Atomic Rollback: Member status remained ACTIVE after audit failure');
    mockState.failAuditInsert = false;
  }

  // =========================================================================
  // 2. Invitations Lifecycle, Email Verification & Token Hashing
  // =========================================================================
  console.log('\n--- 2. Invitations Lifecycle, Verification & Minimization ---');

  let plaintextToken = '';

  // Non-owner cannot create invitation
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ email: 'newcaregiver@example.com', role: 'HELPER' }),
    });
    assert(res.status === 403, 'POST /invitations by non-owner denied with 403 FORBIDDEN');
  }

  // Rejects inviting as OWNER (schema validation)
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ email: 'coowner@example.com', role: 'OWNER' }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Inviting as OWNER strictly rejected with 400 VALIDATION_ERROR');
    assert(data.error?.code === 'VALIDATION_ERROR', 'Rejection code is VALIDATION_ERROR');
  }

  // Rejects inviting an existing active member of the circle
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ email: 'family@kinova.test', role: 'HELPER' }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Inviting existing active member rejected with 400 ALREADY_A_MEMBER');
    assert(data.error?.code === 'ALREADY_A_MEMBER', 'Error code is ALREADY_A_MEMBER');
  }

  // Owner creates valid invitation
  {
    resetMockDb();
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ email: 'newcomer@kinova.test', role: 'FAMILY_MEMBER' }),
    });
    const data = await res.json();
    assert(res.status === 201, 'Owner creates invitation with HTTP 201');
    assert(typeof data.data?.token === 'string' && data.data.token.length === 64, 'Plaintext 64-hex token returned once');
    plaintextToken = data.data?.token;

    // Verify token_hash is NOT returned in API response
    assert((data.data?.invitation as any)?.token_hash === undefined, 'Security: token_hash is NOT exposed in API response');

    // Verify database stores token_hash (SHA-256)
    const expectedHash = crypto.createHash('sha256').update(plaintextToken).digest('hex');
    const dbInvite = mockState.invitations.find(i => i.token_hash === expectedHash);
    assert(!!dbInvite, 'Database stores SHA-256 token_hash');

    // Verify audit log data minimization (invitedEmail omitted)
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'MEMBER_INVITED');
    assert(!!audit, 'Transactional MEMBER_INVITED audit log recorded');
    assert(audit?.details?.invitedEmail === undefined, 'Data Minimization: Raw email omitted from MEMBER_INVITED audit details');
  }

  // Rejects duplicate pending invitation for the same email
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/invitations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ email: 'newcomer@kinova.test', role: 'HELPER' }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Duplicate pending invitation rejected with 400 INVITATION_ALREADY_PENDING');
    assert(data.error?.code === 'INVITATION_ALREADY_PENDING', 'Error code is INVITATION_ALREADY_PENDING');
  }

  // Public preview of invitation details via token (Data Minimization)
  {
    const res = await fetch(`${baseUrl}/api/invitations/${plaintextToken}`);
    const data = await res.json();
    assert(res.status === 200, 'GET /api/invitations/:token returns 200');
    assert(data.data?.circleName === 'Grandma Margaret Care', 'Returns care circle name');
    assert(data.data?.role === 'FAMILY_MEMBER', 'Returns invited role');
    assert(data.data?.expiresAt !== undefined, 'Returns expiresAt');
    assert(data.data?.id === undefined, 'Data Minimization: Internal id omitted from preview');
    assert(data.data?.recipientName === undefined, 'Data Minimization: Care recipient name omitted from preview');
    assert(data.data?.invitedEmail === undefined, 'Data Minimization: Invited email omitted from preview');
  }

  // Acceptance without auth returns 401
  {
    const res = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: plaintextToken }),
    });
    assert(res.status === 401, 'POST /invitations/accept unauthenticated returns 401 UNAUTHORIZED');
  }

  // Acceptance with UNVERIFIED email rejected (P0 security requirement)
  {
    const res = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-unverified' },
      body: JSON.stringify({ token: plaintextToken }),
    });
    const data = await res.json();
    assert(res.status === 403, 'Acceptance with unverified email rejected with 403 EMAIL_NOT_VERIFIED');
    assert(data.error?.code === 'EMAIL_NOT_VERIFIED', 'Error code is EMAIL_NOT_VERIFIED');

    // Ensure invitation remains PENDING
    const expectedHash = crypto.createHash('sha256').update(plaintextToken).digest('hex');
    const inv = mockState.invitations.find(i => i.token_hash === expectedHash);
    assert(inv?.status === 'PENDING', 'Invitation remains PENDING after unverified email rejection');
  }

  // Acceptance with MISMATCHED email rejected
  {
    const res = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-stranger' },
      body: JSON.stringify({ token: plaintextToken }),
    });
    const data = await res.json();
    assert(res.status === 403, 'Acceptance with mismatched email rejected with 403 EMAIL_MISMATCH');
    assert(data.error?.code === 'EMAIL_MISMATCH', 'Error code is EMAIL_MISMATCH');

    // Ensure invitation remains PENDING
    const expectedHash = crypto.createHash('sha256').update(plaintextToken).digest('hex');
    const inv = mockState.invitations.find(i => i.token_hash === expectedHash);
    assert(inv?.status === 'PENDING', 'Invitation remains PENDING after email mismatch rejection');
  }

  // Successful acceptance of invitation by matching verified newcomer
  {
    const res = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-newcomer' },
      body: JSON.stringify({ token: plaintextToken }),
    });
    const data = await res.json();
    assert(res.status === 200, 'POST /invitations/accept returns 200 for matching verified email');
    assert(data.data?.circleId === CIRCLE_ACTIVE_ID, 'Returns joined circle ID');
    assert(data.data?.role === 'FAMILY_MEMBER', 'Returns assigned role');

    // Verify member added to circle
    const member = mockState.members.find(m => m.user_id === USER_NEWCOMER_ID && m.circle_id === CIRCLE_ACTIVE_ID);
    assert(!!member && member.status === 'ACTIVE', 'Newcomer added as ACTIVE member');

    // Verify invitation marked ACCEPTED
    const expectedHash = crypto.createHash('sha256').update(plaintextToken).digest('hex');
    const inv = mockState.invitations.find(i => i.token_hash === expectedHash);
    assert(inv?.status === 'ACCEPTED', 'Invitation status updated to ACCEPTED');

    // Verify audit log
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'INVITATION_ACCEPTED');
    assert(!!audit, 'Transactional INVITATION_ACCEPTED audit log recorded');
  }

  // Duplicate acceptance rejected (cannot reuse token)
  {
    const res = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-newcomer' },
      body: JSON.stringify({ token: plaintextToken }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Duplicate acceptance rejected with 400 INVITATION_ALREADY_USED');
    assert(data.error?.code === 'INVITATION_ALREADY_USED', 'Error code is INVITATION_ALREADY_USED');
  }

  // Expired invitation acceptance rejected AND expiration audit persisted
  {
    resetMockDb();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    mockState.invitations.push({
      id: INVITATION_EXPIRED_ID,
      circle_id: CIRCLE_ACTIVE_ID,
      email: 'newcomer@kinova.test',
      role: 'HELPER',
      token_hash: tokenHash,
      status: 'PENDING',
      invited_by: USER_OWNER_ID,
      expires_at: new Date(Date.now() - 10000), // Expired 10s ago
      created_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    });

    const res = await fetch(`${baseUrl}/api/invitations/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-newcomer' },
      body: JSON.stringify({ token }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Accepting expired invitation rejected with 400 INVITATION_EXPIRED');
    assert(data.error?.code === 'INVITATION_EXPIRED', 'Error code is INVITATION_EXPIRED');

    // Crucial check: Expiration state and audit log MUST persist across rollback
    const inv = mockState.invitations.find(i => i.id === INVITATION_EXPIRED_ID);
    assert(inv?.status === 'EXPIRED', 'PERSISTENCE: Expired invitation marked EXPIRED in dedicated transaction');
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'INVITATION_EXPIRED');
    assert(!!audit, 'PERSISTENCE: INVITATION_EXPIRED audit log recorded and committed');
  }

  // Owner revokes invitation (transitions to REVOKED)
  {
    resetMockDb();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    mockState.invitations.push({
      id: INVITATION_TO_REVOKE_ID,
      circle_id: CIRCLE_ACTIVE_ID,
      email: 'revoke_me@kinova.test',
      role: 'HELPER',
      token_hash: tokenHash,
      status: 'PENDING',
      invited_by: USER_OWNER_ID,
      expires_at: new Date(Date.now() + 1000000),
      created_at: new Date(),
    });

    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/invitations/${INVITATION_TO_REVOKE_ID}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-owner' },
    });
    const data = await res.json();
    assert(res.status === 200, 'Owner successfully revokes invitation with HTTP 200');
    assert(data.data?.status === 'REVOKED', 'Returned invitation status is REVOKED');

    // Audit log check: minimized payload (no raw email)
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'INVITATION_REVOKED');
    assert(!!audit, 'INVITATION_REVOKED audit log recorded');
    assert(audit?.details?.revokedEmail === undefined, 'Data Minimization: Raw email omitted from INVITATION_REVOKED details');
  }

  // Recipient declines / rejects invitation (transitions to REJECTED with INVITATION_REJECTED audit)
  {
    resetMockDb();
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    mockState.invitations.push({
      id: INVITATION_TO_DECLINE_ID,
      circle_id: CIRCLE_ACTIVE_ID,
      email: 'decline_me@kinova.test',
      role: 'HELPER',
      token_hash: tokenHash,
      status: 'PENDING',
      invited_by: USER_OWNER_ID,
      expires_at: new Date(Date.now() + 1000000),
      created_at: new Date(),
    });

    const res = await fetch(`${baseUrl}/api/invitations/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    assert(res.status === 200, 'POST /invitations/reject declines invitation');
    const inv = mockState.invitations.find(i => i.id === INVITATION_TO_DECLINE_ID);
    assert(inv?.status === 'REJECTED', 'Declined invitation transitioned to REJECTED (distinct from REVOKED)');

    // Audit log check: INVITATION_REJECTED with actor_id = null and actor_label = 'Recipient'
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'INVITATION_REJECTED');
    assert(!!audit, 'INVITATION_REJECTED audit log recorded');
    assert(audit?.actor_id === null, 'Recipient rejection audit actor_id is null');
    assert(audit?.actor_label === 'Recipient', 'Recipient rejection audit actor_label is Recipient');
  }

  // =========================================================================
  // 3. Ownership Transfer Lifecycle & Re-Authentication Security
  // =========================================================================
  console.log('\n--- 3. Ownership Transfer Lifecycle & Re-Authentication Security ---');

  let transferId = '';

  // Non-owner cannot initiate transfer
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ proposedOwnerId: USER_FAMILY_ID }),
    });
    assert(res.status === 403, 'POST /ownership-transfer by non-owner denied with 403 FORBIDDEN');
  }

  // Cannot transfer to oneself
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ proposedOwnerId: USER_OWNER_ID }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Transfer to self rejected with 400 CANNOT_TRANSFER_TO_SELF');
    assert(data.error?.code === 'CANNOT_TRANSFER_TO_SELF', 'Error code is CANNOT_TRANSFER_TO_SELF');
  }

  // Cannot transfer to HELPER (must be FAMILY_MEMBER)
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ proposedOwnerId: USER_HELPER_ID }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Transfer to HELPER rejected with 400 PROPOSED_OWNER_MUST_BE_FAMILY_MEMBER');
    assert(data.error?.code === 'PROPOSED_OWNER_MUST_BE_FAMILY_MEMBER', 'Error code is PROPOSED_OWNER_MUST_BE_FAMILY_MEMBER');
  }

  // Owner successfully initiates ownership transfer to active FAMILY_MEMBER
  {
    resetMockDb();
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ proposedOwnerId: USER_FAMILY_ID }),
    });
    const data = await res.json();
    assert(res.status === 201, 'Owner initiates ownership transfer with HTTP 201');
    assert(data.data?.currentOwnerId === USER_OWNER_ID, 'Current owner ID is correct');
    assert(data.data?.proposedOwnerId === USER_FAMILY_ID, 'Proposed owner ID is correct');
    assert(data.data?.status === 'PENDING', 'Offer status is PENDING');
    transferId = data.data?.id;

    // Verify 72-hour expiration window
    const expiresAt = new Date(data.data?.expiresAt).getTime();
    const diffHours = (expiresAt - Date.now()) / (1000 * 60 * 60);
    assert(diffHours >= 71.9 && diffHours <= 72.1, 'Offer expiry is set to exactly 72 hours');

    // Verify audit log
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'OWNERSHIP_TRANSFER_REQUESTED');
    assert(!!audit, 'Transactional OWNERSHIP_TRANSFER_REQUESTED audit log recorded');
    assert(audit?.details?.proposedOwnerId === USER_FAMILY_ID, 'Audit log records proposed owner ID');
  }

  // P0 Security: `x-reauth-confirmed: true` CANNOT bypass re-authentication
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-confirmed': 'true', // Insecure boolean header
      },
      body: JSON.stringify({ transferId }),
    });
    const data = await res.json();
    assert(res.status === 403, 'P0 VULNERABILITY MITIGATED: x-reauth-confirmed: true rejected with 403');
    assert(data.error?.code === 'MISSING_REAUTH_PROOF', 'Missing reauth proof rejected with MISSING_REAUTH_PROOF');
  }

  // Acceptance with invalid / tampered reauth proof rejected
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': 'invalid.tampered.token',
      },
      body: JSON.stringify({ transferId }),
    });
    const data = await res.json();
    assert(res.status === 403, 'Tampered reauth proof rejected with 403 INVALID_REAUTH_PROOF');
    assert(data.error?.code === 'INVALID_REAUTH_PROOF', 'Error code is INVALID_REAUTH_PROOF');
  }

  // Acceptance with expired reauth proof rejected
  {
    const expiredProof = createReauthProof(USER_FAMILY_ID, 'ownership_transfer', -1000); // Expired 1s ago
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': expiredProof,
      },
      body: JSON.stringify({ transferId }),
    });
    const data = await res.json();
    assert(res.status === 403, 'Expired reauth proof rejected with 403 EXPIRED_REAUTH_PROOF');
    assert(data.error?.code === 'EXPIRED_REAUTH_PROOF', 'Error code is EXPIRED_REAUTH_PROOF');
  }

  // Acceptance with reauth proof issued for a different user rejected
  {
    const strangerProof = createReauthProof(USER_STRANGER_ID, 'ownership_transfer');
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': strangerProof,
      },
      body: JSON.stringify({ transferId }),
    });
    const data = await res.json();
    assert(res.status === 403, 'Reauth proof for wrong user rejected with 403 REAUTH_USER_MISMATCH');
    assert(data.error?.code === 'REAUTH_USER_MISMATCH', 'Error code is REAUTH_USER_MISMATCH');
  }

  // Re-authentication endpoint: POST /api/auth/reauthenticate produces valid proof
  let validProof = '';
  {
    // Reauth with bad password fails
    const badRes = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert(badRes.status === 401, 'POST /api/auth/reauthenticate with wrong password returns 401');

    // Reauth with correct password succeeds
    const goodRes = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ password: 'correct-password', purpose: 'ownership_transfer' }),
    });
    const goodData = await goodRes.json();
    assert(goodRes.status === 200, 'POST /api/auth/reauthenticate returns 200 OK');
    assert(typeof goodData.data?.reauthToken === 'string', 'Returns cryptographically signed reauthToken');
    assert(goodData.data?.expiresInSeconds === 300, 'Token validity is 300 seconds (5 min)');
    validProof = goodData.data?.reauthToken;
  }

  // Successful acceptance with valid re-authentication proof: atomic sequential handoff
  {
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': validProof,
      },
      body: JSON.stringify({ transferId }),
    });
    const data = await res.json();
    assert(res.status === 200, 'Designated FAMILY_MEMBER accepts transfer with reauth proof (HTTP 200)');
    assert(data.data?.newRole === 'OWNER', 'Returned newRole is OWNER');

    // Invariant: Proposed owner is now OWNER
    const newOwner = mockState.members.find(m => m.circle_id === CIRCLE_ACTIVE_ID && m.user_id === USER_FAMILY_ID)!;
    assert(newOwner?.role === 'OWNER', 'ATOMIC HANDOFF: Proposed owner promoted to OWNER');

    // Invariant: Old owner is now FAMILY_MEMBER
    const oldOwner = mockState.members.find(m => m.circle_id === CIRCLE_ACTIVE_ID && m.user_id === USER_OWNER_ID)!;
    assert(oldOwner?.role === 'FAMILY_MEMBER', 'ATOMIC HANDOFF: Old owner demoted to FAMILY_MEMBER');

    // Invariant: Exactly one active OWNER exists in circle
    const activeOwners = mockState.members.filter(m => m.circle_id === CIRCLE_ACTIVE_ID && m.role === 'OWNER' && m.status === 'ACTIVE');
    assert(activeOwners.length === 1, 'EXACTLY ONE ACTIVE OWNER INVARIANT: Found exactly 1 active Owner');

    // Invariant: Offer status is ACCEPTED
    const offer = mockState.transferOffers.find(o => o.id === transferId);
    assert(offer?.status === 'ACCEPTED', 'Transfer offer status transitioned to ACCEPTED');

    // Invariant: Audited
    const auditAccept = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'OWNERSHIP_TRANSFER_ACCEPTED');
    assert(!!auditAccept, 'OWNERSHIP_TRANSFER_ACCEPTED audit log recorded');
  }

  // =========================================================================
  // 4. Advanced Security Verification (Multi-Instance, Restart & Rate Limiting)
  // =========================================================================
  console.log('\n--- 4. Advanced Security: Multi-Instance, Restart, Rate Limits & Fail-Closed ---');

  // Test 4A: Replay defense across simulated API restart
  {
    // The proof 'validProof' was consumed in the previous step and stored in mockState.consumedTokens (PostgreSQL).
    // Simulate an API restart: in-memory state of Node process is refreshed/restarted, but PostgreSQL table persists!
    mockState.members.find(m => m.user_id === USER_FAMILY_ID)!.role = 'FAMILY_MEMBER';
    mockState.members.find(m => m.user_id === USER_OWNER_ID)!.role = 'OWNER';
    const offerRestart = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);

    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': validProof, // Already consumed prior to restart
      },
      body: JSON.stringify({ transferId: offerRestart.id }),
    });
    const data = await res.json();
    assert(res.status === 403, 'RESTART REPLAY DEFENSE: Consumed proof rejected across process restart (HTTP 403)');
    assert(data.error?.code === 'REAUTH_PROOF_ALREADY_USED', 'Error code is REAUTH_PROOF_ALREADY_USED');
  }

  // Test 4B: Replay defense across two simulated API instances (Multi-instance deployment)
  {
    // Start a second Express server instance (Instance B) pointing to the same shared database
    mockState.transferOffers = [];
    const appInstanceB = express();
    appInstanceB.use(express.json());
    appInstanceB.use(transfersRouter);

    const serverInstanceB = createServer(appInstanceB);
    await new Promise<void>(resolve => serverInstanceB.listen(0, '127.0.0.1', () => resolve()));
    const portB = (serverInstanceB.address() as any).port;
    const baseUrlInstanceB = `http://127.0.0.1:${portB}`;

    // Reset membership and create a new offer
    mockState.members.find(m => m.user_id === USER_FAMILY_ID)!.role = 'FAMILY_MEMBER';
    mockState.members.find(m => m.user_id === USER_OWNER_ID)!.role = 'OWNER';
    const multiOffer = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);

    // Generate a fresh proof
    const freshProof = createReauthProof(USER_FAMILY_ID, 'ownership_transfer');

    // Instance A consumes the proof
    const resA = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': freshProof,
      },
      body: JSON.stringify({ transferId: multiOffer.id }),
    });
    assert(resA.status === 200, 'MULTI-INSTANCE: Instance A accepts and consumes proof');

    // Attacker immediately replays the same proof to Instance B on another offer
    mockState.transferOffers = [];
    mockState.members.find(m => m.user_id === USER_FAMILY_ID)!.role = 'FAMILY_MEMBER';
    mockState.members.find(m => m.user_id === USER_OWNER_ID)!.role = 'OWNER';
    const multiOffer2 = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);

    const resB = await fetch(`${baseUrlInstanceB}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': freshProof, // Replayed against Instance B
      },
      body: JSON.stringify({ transferId: multiOffer2.id }),
    });
    const dataB = await resB.json();
    assert(resB.status === 403, 'MULTI-INSTANCE: Instance B rejects replayed proof via shared DB (HTTP 403)');
    assert(dataB.error?.code === 'REAUTH_PROOF_ALREADY_USED', 'Instance B returns REAUTH_PROOF_ALREADY_USED');

    serverInstanceB.close();
  }

  // Test 4C: Simultaneous parallel consumption of the exact same proof
  {
    mockState.transferOffers = [];
    mockState.members.find(m => m.user_id === USER_FAMILY_ID)!.role = 'FAMILY_MEMBER';
    mockState.members.find(m => m.user_id === USER_OWNER_ID)!.role = 'OWNER';
    const raceOffer = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);
    const raceProof = createReauthProof(USER_FAMILY_ID, 'ownership_transfer');

    // Fire two concurrent requests presenting the same proof simultaneously
    const [req1, req2] = await Promise.all([
      fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-family',
          'x-reauth-token': raceProof,
        },
        body: JSON.stringify({ transferId: raceOffer.id }),
      }),
      fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-family',
          'x-reauth-token': raceProof,
        },
        body: JSON.stringify({ transferId: raceOffer.id }),
      }),
    ]);

    const statuses = [req1.status, req2.status].sort();
    assert(statuses[0] === 200 && statuses[1] === 403, 'ATOMIC RACE DEFENSE: Exactly one concurrent request succeeded (200) and one was rejected (403)');
  }

  // Test 4D: Re-authentication rate limiting (5 attempts allowed, 6th rejected with 429)
  {
    await resetRateLimits();
    const results = [];
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
        body: JSON.stringify({ password: 'wrong-password' }),
      });
      results.push(res.status);
    }
    assert(results.every(s => s === 401), 'First 5 re-auth attempts returned 401 for wrong password');

    // 6th attempt within window should be rate-limited with HTTP 429
    const blockedRes = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ password: 'correct-password' }),
    });
    const blockedData = await blockedRes.json();
    assert(blockedRes.status === 429, 'RATE LIMITING: 6th re-auth attempt rejected with HTTP 429 TOO_MANY_REQUESTS');
    assert(blockedData.error?.code === 'TOO_MANY_REQUESTS', 'Error code is TOO_MANY_REQUESTS');
    assert(blockedRes.headers.get('Retry-After') !== null, 'Retry-After header is returned');
    await resetRateLimits();
  }

  // Test 4D.1: Multi-instance shared rate limiting across separate API instances via PostgreSQL
  {
    await resetRateLimits();
    // Spin up second Express instance sharing the same DB mock
    const appB = express();
    appB.use(express.json());
    appB.use(authRouter);
    appB.use(transfersRouter);
    const serverB = createServer(appB);
    await new Promise<void>((resolve) => serverB.listen(0, resolve));
    const addrB = serverB.address() as any;
    const baseUrlB = `http://127.0.0.1:${addrB.port}`;

    try {
      // 3 attempts on Instance A
      for (let i = 0; i < 3; i++) {
        const resA = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
          body: JSON.stringify({ password: 'wrong-password' }),
        });
        assert(resA.status === 401, `Instance A attempt ${i + 1} returned 401`);
      }

      // 2 attempts on Instance B
      for (let i = 0; i < 2; i++) {
        const resB = await fetch(`${baseUrlB}/api/auth/reauthenticate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
          body: JSON.stringify({ password: 'wrong-password' }),
        });
        assert(resB.status === 401, `Instance B attempt ${i + 4} returned 401`);
      }

      // 6th attempt on Instance B must be rate-limited (HTTP 429) because state is shared in DB
      const blockedB = await fetch(`${baseUrlB}/api/auth/reauthenticate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
        body: JSON.stringify({ password: 'correct-password' }),
      });
      assert(blockedB.status === 429, 'MULTI-INSTANCE RATE LIMITING: Instance B blocked attempt 6 with HTTP 429');

      // 7th attempt on Instance A must also be rate-limited (HTTP 429)
      const blockedA = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
        body: JSON.stringify({ password: 'correct-password' }),
      });
      assert(blockedA.status === 429, 'MULTI-INSTANCE RATE LIMITING: Instance A blocked attempt 7 with HTTP 429');
    } finally {
      await new Promise<void>((resolve) => serverB.close(() => resolve()));
      await resetRateLimits();
    }
  }

  // Test 4D.2: Re-authentication timestamp and lifetime tampering protections
  {
    const secret = getSigningKey();

    // A. Future issued-at timestamp (iat in future beyond 60s tolerance)
    const futurePayload = {
      sub: USER_FAMILY_ID,
      purpose: 'ownership_transfer',
      jti: crypto.randomUUID(),
      iat: Date.now() + 5 * 60 * 1000,
      exp: Date.now() + 10 * 60 * 1000,
    };
    const encFuture = Buffer.from(JSON.stringify(futurePayload)).toString('base64url');
    const sigFuture = crypto.createHmac('sha256', secret).update(encFuture).digest('base64url');
    const futureToken = `${encFuture}.${sigFuture}`;
    const checkFuture = await verifyAndConsumeReauthProof(futureToken, USER_FAMILY_ID);
    assert(checkFuture.valid === false, 'TIMESTAMP TAMPER DEFENSE: Token with future iat rejected');
    assert(checkFuture.code === 'INVALID_REAUTH_PROOF', 'Future iat code is INVALID_REAUTH_PROOF');

    // B. Inverted timestamp bounds (exp <= iat, unexpired)
    const invertedPayload = {
      sub: USER_FAMILY_ID,
      purpose: 'ownership_transfer',
      jti: crypto.randomUUID(),
      iat: Date.now() + 10_000,
      exp: Date.now() + 5_000,
    };
    const encInverted = Buffer.from(JSON.stringify(invertedPayload)).toString('base64url');
    const sigInverted = crypto.createHmac('sha256', secret).update(encInverted).digest('base64url');
    const invertedToken = `${encInverted}.${sigInverted}`;
    const checkInverted = await verifyAndConsumeReauthProof(invertedToken, USER_FAMILY_ID);
    assert(checkInverted.valid === false, 'TIMESTAMP TAMPER DEFENSE: Token with exp <= iat rejected');
    assert(checkInverted.code === 'INVALID_REAUTH_PROOF', 'Inverted timestamp code is INVALID_REAUTH_PROOF');

    // C. Excessive lifetime (> 10 minutes)
    const excessivePayload = {
      sub: USER_FAMILY_ID,
      purpose: 'ownership_transfer',
      jti: crypto.randomUUID(),
      iat: Date.now(),
      exp: Date.now() + 15 * 60 * 1000, // 15 minutes exceeds 10m limit
    };
    const encExcessive = Buffer.from(JSON.stringify(excessivePayload)).toString('base64url');
    const sigExcessive = crypto.createHmac('sha256', secret).update(encExcessive).digest('base64url');
    const excessiveToken = `${encExcessive}.${sigExcessive}`;
    const checkExcessive = await verifyAndConsumeReauthProof(excessiveToken, USER_FAMILY_ID);
    assert(checkExcessive.valid === false, 'LIFETIME BOUND DEFENSE: Token exceeding 10 min lifetime rejected');
    assert(checkExcessive.code === 'INVALID_REAUTH_PROOF', 'Excessive lifetime code is INVALID_REAUTH_PROOF');

    // D. Database error during reauth verification fails closed
    mockState.failReauthDb = true;
    const validProof = createReauthProof(USER_FAMILY_ID);
    const checkDbFail = await verifyAndConsumeReauthProof(validProof, USER_FAMILY_ID);
    assert(checkDbFail.valid === false, 'FAIL-CLOSED: verifyAndConsumeReauthProof returns invalid on DB failure');
    assert(checkDbFail.code === 'REAUTH_DATABASE_ERROR', 'DB failure returns REAUTH_DATABASE_ERROR');

    // Verify HTTP route rejects with HTTP 500 when database fails
    mockState.members.find(m => m.user_id === USER_FAMILY_ID)!.role = 'FAMILY_MEMBER';
    mockState.members.find(m => m.user_id === USER_OWNER_ID)!.role = 'OWNER';
    mockState.transferOffers = [];
    const failOffer = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);
    const httpDbFailRes = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': validProof,
      },
      body: JSON.stringify({ transferId: failOffer.id }),
    });
    assert(httpDbFailRes.status === 500, 'FAIL-CLOSED: POST /ownership-transfer/accept rejects with HTTP 500 on DB error');
    const httpDbFailData = await httpDbFailRes.json();
    assert(httpDbFailData.error?.code === 'REAUTH_DATABASE_ERROR', 'Response code is REAUTH_DATABASE_ERROR');
    mockState.failReauthDb = false;
    // Clean up pending offer
    mockState.transferOffers = [];

    // E. Database error during rate limiting fails closed (HTTP 500)
    mockState.failRateLimitDb = true;
    const rateLimitFailRes = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ password: 'correct-password' }),
    });
    assert(rateLimitFailRes.status === 500, 'FAIL-CLOSED: Rate limiter returns HTTP 500 on database error');
    mockState.failRateLimitDb = false;
    await resetRateLimits();
  }

  // Test 4E: Missing or weak signing secret fails closed
  {
    const originalSecret = process.env.REAUTH_HMAC_SECRET;
    try {
      // Set to weak/short secret
      process.env.REAUTH_HMAC_SECRET = 'short_weak_secret';
      let threwOnCreate = false;
      try {
        createReauthProof(USER_FAMILY_ID);
      } catch (err: any) {
        threwOnCreate = true;
        assert(err.message.includes('missing or insecure'), 'createReauthProof threw on weak secret');
      }
      assert(threwOnCreate, 'FAIL-CLOSED: Token creation refused when secret is weaker than 32 characters');

      // Verify token with weak secret returns error code without crash
      const checkRes = await verifyAndConsumeReauthProof('some.token', USER_FAMILY_ID);
      assert(checkRes.valid === false, 'FAIL-CLOSED: verifyAndConsumeReauthProof returns invalid on weak secret');
      assert(checkRes.code === 'REAUTH_SECRET_MISCONFIGURED', 'Error code is REAUTH_SECRET_MISCONFIGURED');
    } finally {
      process.env.REAUTH_HMAC_SECRET = originalSecret;
    }
  }

  // Test 4F: Proposed owner declines / rejects transfer offer
  {
    resetMockDb();
    const offer = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);

    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-family' },
      body: JSON.stringify({ transferId: offer.id }),
    });
    const data = await res.json();
    assert(res.status === 200, 'Proposed owner declines transfer offer with HTTP 200');

    // Verify offer status is REJECTED
    const dbOffer = mockState.transferOffers.find(o => o.id === offer.id);
    assert(dbOffer?.status === 'REJECTED', 'Offer status transitioned to REJECTED');

    // Verify audit log
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'OWNERSHIP_TRANSFER_REJECTED');
    assert(!!audit, 'OWNERSHIP_TRANSFER_REJECTED audit log recorded');
  }

  // Test 4G: Current Owner cancels pending transfer offer
  {
    resetMockDb();
    const offer = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);

    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-owner' },
      body: JSON.stringify({ transferId: offer.id }),
    });
    assert(res.status === 200, 'Owner cancels transfer offer with HTTP 200');

    // Verify offer status is CANCELLED
    const dbOffer = mockState.transferOffers.find(o => o.id === offer.id);
    assert(dbOffer?.status === 'CANCELLED', 'Offer status transitioned to CANCELLED');

    // Verify audit log
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'OWNERSHIP_TRANSFER_CANCELLED');
    assert(!!audit, 'OWNERSHIP_TRANSFER_CANCELLED audit log recorded');
  }

  // Test 4H: Expired transfer offer acceptance rejected AND expiration audit persisted
  {
    resetMockDb();
    const expiredOffer: MockTransferOffer = {
      id: OFFER_EXPIRED_72H_ID,
      circle_id: CIRCLE_ACTIVE_ID,
      current_owner_id: USER_OWNER_ID,
      proposed_owner_id: USER_FAMILY_ID,
      status: 'PENDING',
      expires_at: new Date(Date.now() - 1000), // Expired
      created_at: new Date(Date.now() - 73 * 60 * 60 * 1000),
      updated_at: new Date(),
    };
    mockState.transferOffers.push(expiredOffer);

    const proof = createReauthProof(USER_FAMILY_ID, 'ownership_transfer');
    const res = await fetch(`${baseUrl}/api/circles/${CIRCLE_ACTIVE_ID}/ownership-transfer/accept`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-family',
        'x-reauth-token': proof,
      },
      body: JSON.stringify({ transferId: OFFER_EXPIRED_72H_ID }),
    });
    const data = await res.json();
    assert(res.status === 400, 'Accepting offer expired past 72h rejected with 400 TRANSFER_OFFER_EXPIRED');
    assert(data.error?.code === 'TRANSFER_OFFER_EXPIRED', 'Error code is TRANSFER_OFFER_EXPIRED');

    // Crucial check: Expiration state and audit log MUST persist across rollback
    const offer = mockState.transferOffers.find(o => o.id === OFFER_EXPIRED_72H_ID);
    assert(offer?.status === 'EXPIRED', 'PERSISTENCE: Expired transfer offer marked EXPIRED in dedicated transaction');
    const audit = mockState.auditLogs.find(a => a.circle_id === CIRCLE_ACTIVE_ID && a.action === 'OWNERSHIP_TRANSFER_EXPIRED');
    assert(!!audit, 'PERSISTENCE: OWNERSHIP_TRANSFER_EXPIRED audit log recorded and committed');
  }

  // Test 4I: Ownership transfer acceptance rollback on audit log insertion failure
  {
    resetMockDb();
    const offer = await initiateOwnershipTransfer(CIRCLE_ACTIVE_ID, USER_OWNER_ID, 'owner@kinova.test', USER_FAMILY_ID);
    mockState.failAuditInsert = true;
    let failedFlag = false;

    try {
      await acceptOwnershipTransfer(CIRCLE_ACTIVE_ID, offer.id, USER_FAMILY_ID, 'family@kinova.test', true);
    } catch (err: any) {
      failedFlag = true;
      assert(err.message.includes('audit log table failure'), 'acceptOwnershipTransfer threw on audit failure');
    }
    assert(failedFlag, 'acceptOwnershipTransfer threw exception on audit failure');

    // Invariant: Roles remained unchanged due to rollback
    const ownerMember = mockState.members.find(m => m.user_id === USER_OWNER_ID)!;
    const familyMember = mockState.members.find(m => m.user_id === USER_FAMILY_ID)!;
    assert(ownerMember.role === 'OWNER', 'Atomic Rollback: Old owner remained OWNER');
    assert(familyMember.role === 'FAMILY_MEMBER', 'Atomic Rollback: Proposed owner remained FAMILY_MEMBER');
    const offerCheck = mockState.transferOffers.find(o => o.id === offer.id)!;
    assert(offerCheck.status === 'PENDING', 'Atomic Rollback: Transfer offer remained PENDING');
    mockState.failAuditInsert = false;
  }
}
