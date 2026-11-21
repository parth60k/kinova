/**
 * Kinova Phase 3: Incoming Invitations Inbox Verification Test Suite
 *
 * Verifies:
 * - GET /api/invitations/incoming: verified email scoping, exclusion of expired/closed/revoked, token redaction.
 * - POST /api/invitations/:invitationId/accept: acceptance by ID, email verification check, email match check,
 *   single-use guarantee, expiry check, audit logging, and membership addition.
 * - POST /api/invitations/:invitationId/reject: decline by ID, permission check, status update, audit logging.
 * - Preservation of existing token-based endpoints and web API client methods.
 */

import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer, type Server } from 'node:http';
import crypto from 'node:crypto';
import { pool } from '../apps/api/src/db/client.js';
import { supabaseAdmin } from '../apps/api/src/middleware/auth.js';
import invitationsRouter from '../apps/api/src/routes/invitations.js';
import type { InvitableRole, InvitationStatus } from '@kinova/shared';

// Polyfill environment variables for Node.js test execution
process.env.VITE_SUPABASE_URL = 'https://test.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-min-length-for-testing';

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

console.log('================================================================');
console.log('Kinova: Incoming Invitations Inbox Test Suite');
console.log('================================================================\n');

// ---------------------------------------------------------------------------
// Standard UUIDs for Controlled State
// ---------------------------------------------------------------------------
const ID = {
  userOwner: '11111111-1111-4111-8111-111111111111',
  userRecipient: '22222222-2222-4222-8222-222222222222',
  userUnconfirmed: '33333333-3333-4333-8333-333333333333',
  userOther: '44444444-4444-4444-8444-444444444444',

  circleActive: '55555555-5555-4555-8555-555555555555',
  circleClosed: '66666666-6666-4666-8666-666666666666',

  invValidRecipient: 'aaaaaaaa-1111-4111-8111-111111111111',
  invExpiredRecipient: 'bbbbbbbb-2222-4222-8222-222222222222',
  invClosedCircle: 'cccccccc-3333-4333-8333-333333333333',
  invRevoked: 'dddddddd-4444-4444-8444-444444444444',
  invAccepted: 'eeeeeeee-5555-4555-8555-555555555555',
  invOther: 'ffffffff-6666-4666-8666-666666666666',
  invUnconfirmed: '00000000-7777-4777-8777-777777777777',
  invToDecline: '99999999-8888-4888-8888-888888888888',
};

interface MockUser {
  id: string;
  auth_id: string;
  email: string;
  display_name: string;
  email_confirmed_at: string | null;
}

interface MockCircle {
  id: string;
  name: string;
  recipient_name: string;
  status: 'ACTIVE' | 'CLOSED';
}

interface MockInvitation {
  id: string;
  circle_id: string;
  email: string;
  role: InvitableRole;
  status: InvitationStatus;
  token_hash: string;
  invited_by: string;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

interface MockMember {
  id: string;
  circle_id: string;
  user_id: string | null;
  role: string;
  status: 'ACTIVE' | 'REMOVED';
  joined_at: Date;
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

const mockState = {
  users: [] as MockUser[],
  circles: [] as MockCircle[],
  invitations: [] as MockInvitation[],
  members: [] as MockMember[],
  auditLogs: [] as MockAuditLog[],
};

function resetMockDb() {
  mockState.users = [
    {
      id: ID.userOwner,
      auth_id: 'auth-owner',
      email: 'owner@kinova.test',
      display_name: 'Alice Owner',
      email_confirmed_at: '2026-01-01T00:00:00Z',
    },
    {
      id: ID.userRecipient,
      auth_id: 'auth-recipient',
      email: 'recipient@kinova.test',
      display_name: 'Bob Caregiver',
      email_confirmed_at: '2026-01-01T00:00:00Z',
    },
    {
      id: ID.userUnconfirmed,
      auth_id: 'auth-unconfirmed',
      email: 'unconfirmed@kinova.test',
      display_name: 'Unconfirmed User',
      email_confirmed_at: null, // Unverified email!
    },
    {
      id: ID.userOther,
      auth_id: 'auth-other',
      email: 'other@kinova.test',
      display_name: 'David Other',
      email_confirmed_at: '2026-01-01T00:00:00Z',
    },
  ];

  mockState.circles = [
    {
      id: ID.circleActive,
      name: 'Grandma Margaret Care',
      recipient_name: 'Margaret',
      status: 'ACTIVE',
    },
    {
      id: ID.circleClosed,
      name: 'Closed Care Circle',
      recipient_name: 'Arthur',
      status: 'CLOSED',
    },
  ];

  mockState.members = [
    {
      id: 'm-owner',
      circle_id: ID.circleActive,
      user_id: ID.userOwner,
      role: 'OWNER',
      status: 'ACTIVE',
      joined_at: new Date('2026-01-01'),
    },
  ];

  mockState.auditLogs = [];

  const now = Date.now();
  const future = new Date(now + 7 * 24 * 60 * 60 * 1000);
  const past = new Date(now - 24 * 60 * 60 * 1000);

  const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

  mockState.invitations = [
    // 1. Valid pending invite for recipient@kinova.test in active circle
    {
      id: ID.invValidRecipient,
      circle_id: ID.circleActive,
      email: 'recipient@kinova.test',
      role: 'FAMILY_MEMBER',
      status: 'PENDING',
      token_hash: hash('valid-token-1'),
      invited_by: ID.userOwner,
      expires_at: future,
      created_at: new Date(now - 3600000),
      updated_at: new Date(now - 3600000),
    },
    // 2. Expired invite for recipient@kinova.test
    {
      id: ID.invExpiredRecipient,
      circle_id: ID.circleActive,
      email: 'recipient@kinova.test',
      role: 'HELPER',
      status: 'PENDING',
      token_hash: hash('expired-token-2'),
      invited_by: ID.userOwner,
      expires_at: past,
      created_at: new Date(now - 86400000 * 8),
      updated_at: new Date(now - 86400000 * 8),
    },
    // 3. Invite in CLOSED circle
    {
      id: ID.invClosedCircle,
      circle_id: ID.circleClosed,
      email: 'recipient@kinova.test',
      role: 'FAMILY_MEMBER',
      status: 'PENDING',
      token_hash: hash('closed-token-3'),
      invited_by: ID.userOwner,
      expires_at: future,
      created_at: new Date(now - 3600000),
      updated_at: new Date(now - 3600000),
    },
    // 4. Revoked invite
    {
      id: ID.invRevoked,
      circle_id: ID.circleActive,
      email: 'recipient@kinova.test',
      role: 'FAMILY_MEMBER',
      status: 'REVOKED',
      token_hash: hash('revoked-token-4'),
      invited_by: ID.userOwner,
      expires_at: future,
      created_at: new Date(now - 3600000),
      updated_at: new Date(now - 1800000),
    },
    // 5. Accepted invite
    {
      id: ID.invAccepted,
      circle_id: ID.circleActive,
      email: 'recipient@kinova.test',
      role: 'FAMILY_MEMBER',
      status: 'ACCEPTED',
      token_hash: hash('accepted-token-5'),
      invited_by: ID.userOwner,
      expires_at: future,
      created_at: new Date(now - 3600000),
      updated_at: new Date(now - 1800000),
    },
    // 6. Valid pending invite for other@kinova.test
    {
      id: ID.invOther,
      circle_id: ID.circleActive,
      email: 'other@kinova.test',
      role: 'HELPER',
      status: 'PENDING',
      token_hash: hash('other-token-6'),
      invited_by: ID.userOwner,
      expires_at: future,
      created_at: new Date(now - 3600000),
      updated_at: new Date(now - 3600000),
    },
    // 7. Invite for unconfirmed user
    {
      id: ID.invUnconfirmed,
      circle_id: ID.circleActive,
      email: 'unconfirmed@kinova.test',
      role: 'HELPER',
      status: 'PENDING',
      token_hash: hash('unconfirmed-token-7'),
      invited_by: ID.userOwner,
      expires_at: future,
      created_at: new Date(now - 3600000),
      updated_at: new Date(now - 3600000),
    },
  ];
}

// ---------------------------------------------------------------------------
// Mock SQL Driver
// ---------------------------------------------------------------------------
function executeMockSql(queryText: string, params: any[] = []): { rows: any[]; rowCount: number } {
  const q = queryText.replace(/\s+/g, ' ').trim();

  // 1. SELECT users WHERE auth_id = $1
  if (q.includes('FROM users WHERE auth_id = $1')) {
    const user = mockState.users.find((u) => u.auth_id === params[0]);
    if (user) {
      return {
        rows: [
          {
            id: user.id,
            auth_id: user.auth_id,
            email: user.email,
            display_name: user.display_name,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 2. getIncomingInvitations
  if (q.includes('FROM circle_invitations ci') && q.includes('c.status = \'ACTIVE\'')) {
    const email = params[0]?.toLowerCase();
    const now = new Date();
    const matching = mockState.invitations.filter((inv) => {
      const circle = mockState.circles.find((c) => c.id === inv.circle_id);
      return (
        inv.email.toLowerCase() === email &&
        inv.status === 'PENDING' &&
        inv.expires_at > now &&
        circle?.status === 'ACTIVE'
      );
    });

    const rows = matching.map((inv) => {
      const circle = mockState.circles.find((c) => c.id === inv.circle_id)!;
      const inviter = mockState.users.find((u) => u.id === inv.invited_by);
      return {
        id: inv.id,
        circle_id: inv.circle_id,
        role: inv.role,
        status: inv.status,
        expires_at: inv.expires_at,
        created_at: inv.created_at,
        circle_name: circle.name,
        recipient_name: circle.recipient_name,
        inviter_name: inviter?.display_name || 'Circle Owner',
      };
    });

    return { rows, rowCount: rows.length };
  }

  // 3. Lock invitation: SELECT id, circle_id, email, role, status, expires_at FROM circle_invitations WHERE id = $1 FOR UPDATE
  if (q.includes('FROM circle_invitations') && q.includes('WHERE id = $1') && q.includes('FOR UPDATE')) {
    const inv = mockState.invitations.find((i) => i.id === params[0]);
    return {
      rows: inv
        ? [
            {
              id: inv.id,
              circle_id: inv.circle_id,
              email: inv.email,
              role: inv.role,
              status: inv.status,
              expires_at: inv.expires_at,
            },
          ]
        : [],
      rowCount: inv ? 1 : 0,
    };
  }

  // 4. prelimRes: SELECT id, circle_id FROM circle_invitations WHERE id = $1
  if (q.includes('FROM circle_invitations WHERE id = $1')) {
    const inv = mockState.invitations.find((i) => i.id === params[0]);
    return {
      rows: inv ? [{ id: inv.id, circle_id: inv.circle_id }] : [],
      rowCount: inv ? 1 : 0,
    };
  }

  // 5. prelimRes: SELECT id, circle_id FROM circle_invitations WHERE token_hash = $1
  if (q.includes('FROM circle_invitations WHERE token_hash = $1')) {
    const inv = mockState.invitations.find((i) => i.token_hash === params[0]);
    return {
      rows: inv ? [{ id: inv.id, circle_id: inv.circle_id }] : [],
      rowCount: inv ? 1 : 0,
    };
  }

  // 6. Lock circle: SELECT id, status FROM circles WHERE id = $1 FOR UPDATE
  if (q.includes('FROM circles WHERE id = $1 FOR UPDATE') || q.includes('FROM circles WHERE id = $1')) {
    const circle = mockState.circles.find((c) => c.id === params[0]);
    return {
      rows: circle ? [{ id: circle.id, status: circle.status, name: circle.name, recipient_name: circle.recipient_name }] : [],
      rowCount: circle ? 1 : 0,
    };
  }

  // 7. Check existing active membership: SELECT id FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'
  if (q.includes('FROM circle_members') && q.includes('circle_id = $1') && q.includes('user_id = $2')) {
    const member = mockState.members.find(
      (m) => m.circle_id === params[0] && m.user_id === params[1] && m.status === 'ACTIVE'
    );
    return { rows: member ? [member] : [], rowCount: member ? 1 : 0 };
  }

  // 8. UPDATE circle_invitations SET status = 'ACCEPTED' / 'REJECTED' / 'EXPIRED'
  if (q.includes('UPDATE circle_invitations')) {
    if (q.includes('SET status = \'EXPIRED\'')) {
      const invId = params[0];
      const inv = mockState.invitations.find((i) => i.id === invId);
      if (inv) {
        inv.status = 'EXPIRED';
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (q.includes('SET status = \'ACCEPTED\'')) {
      const invId = params[0];
      const inv = mockState.invitations.find((i) => i.id === invId && i.status === 'PENDING');
      if (inv) {
        inv.status = 'ACCEPTED';
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    if (q.includes('SET status = \'REJECTED\'')) {
      const invId = params[0];
      const inv = mockState.invitations.find((i) => i.id === invId && i.status === 'PENDING');
      if (inv) {
        inv.status = 'REJECTED';
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  }

  // 9. INSERT INTO circle_members
  if (q.includes('INSERT INTO circle_members')) {
    const newMember: MockMember = {
      id: `m-${Date.now()}`,
      circle_id: params[0],
      user_id: params[1],
      role: params[2],
      status: 'ACTIVE',
      joined_at: new Date(),
    };
    mockState.members.push(newMember);
    return { rows: [newMember], rowCount: 1 };
  }

  // 10. INSERT INTO audit_logs
  if (q.includes('INSERT INTO audit_logs')) {
    let action = 'UNKNOWN';
    if (q.includes('INVITATION_ACCEPTED')) {
      action = 'INVITATION_ACCEPTED';
    } else if (q.includes('INVITATION_REJECTED')) {
      action = 'INVITATION_REJECTED';
    } else if (q.includes('INVITATION_EXPIRED')) {
      action = 'INVITATION_EXPIRED';
    } else if (typeof params[3] === 'string' && !params[3].includes('-')) {
      action = params[3];
    }

    const log: MockAuditLog = {
      id: `log-${Date.now()}`,
      circle_id: params[0],
      actor_id: params[1],
      actor_label: params[2],
      action,
      resource_type: 'invitation',
      resource_id: params[3],
      details: params[4],
      created_at: new Date(),
    };
    mockState.auditLogs.push(log);
    return { rows: [log], rowCount: 1 };
  }

  return { rows: [], rowCount: 0 };
}

// Hook pool
(pool as any).query = async (text: any, params?: any) => {
  const queryText = typeof text === 'string' ? text : text?.text;
  return executeMockSql(queryText, params);
};

(pool as any).connect = async () => {
  return {
    query: async (text: any, params?: any) => {
      const queryText = typeof text === 'string' ? text : text?.text;
      if (queryText.includes('BEGIN') || queryText.includes('COMMIT') || queryText.includes('ROLLBACK')) {
        return { rows: [], rowCount: 0 };
      }
      return executeMockSql(queryText, params);
    },
    release: () => {},
  };
};

// Hook supabaseAdmin.auth.getUser
(supabaseAdmin.auth as any).getUser = async (token: string) => {
  if (token === 'token-recipient') {
    return {
      data: {
        user: {
          id: 'auth-recipient',
          email: 'recipient@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00Z',
        },
      },
      error: null,
    };
  }
  if (token === 'token-unconfirmed') {
    return {
      data: {
        user: {
          id: 'auth-unconfirmed',
          email: 'unconfirmed@kinova.test',
          email_confirmed_at: null, // Unconfirmed email!
        },
      },
      error: null,
    };
  }
  if (token === 'token-other') {
    return {
      data: {
        user: {
          id: 'auth-other',
          email: 'other@kinova.test',
          email_confirmed_at: '2026-01-01T00:00:00Z',
        },
      },
      error: null,
    };
  }
  return { data: { user: null }, error: { message: 'Invalid token' } };
};

// ---------------------------------------------------------------------------
// Setup Express Application
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use(invitationsRouter);

let server: Server;
let baseUrl: string;

async function runTests() {
  await new Promise<void>((resolve) => {
    server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') {
        baseUrl = `http://127.0.0.1:${address.port}`;
      }
      resolve();
    });
  });

  try {
    resetMockDb();

    // -----------------------------------------------------------------------
    // Section 1: GET /api/invitations/incoming Discovery Endpoint
    // -----------------------------------------------------------------------
    console.log('--- 1. Discovery: GET /api/invitations/incoming ---');

    // 1.1 Unauthenticated request returns 401
    {
      const res = await fetch(`${baseUrl}/api/invitations/incoming`);
      assert(res.status === 401, 'Unauthenticated request to /api/invitations/incoming returns 401');
    }

    // 1.2 User B (recipient) discovers their unexpired pending invite
    {
      const res = await fetch(`${baseUrl}/api/invitations/incoming`, {
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 200, 'Authenticated recipient receives HTTP 200');
      const body: any = await res.json();
      assert(body.success === true, 'Response body success is true');
      assert(Array.isArray(body.data), 'Response data is an array');
      assert(body.data.length === 1, 'Only the active, pending, unexpired invite is returned (count: 1)');

      const inv = body.data[0];
      assert(inv.id === ID.invValidRecipient, 'Correct invitation ID returned');
      assert(inv.circleName === 'Grandma Margaret Care', 'Includes circle name');
      assert(inv.recipientName === 'Margaret', 'Includes care recipient name');
      assert(inv.role === 'FAMILY_MEMBER', 'Includes invited role');
      assert(inv.inviterName === 'Alice Owner', 'Includes inviter display name');
      assert(Boolean(inv.expiresAt && inv.createdAt), 'Includes expiration and creation timestamps');

      // Crucial Security Requirement: Token and Token Hash are NEVER returned
      assert(inv.token === undefined, 'Plaintext token is STRICTLY absent from response');
      assert(inv.token_hash === undefined, 'token_hash is STRICTLY absent from response');
    }

    // 1.3 Other user (User C) only sees invitations addressed to them
    {
      const res = await fetch(`${baseUrl}/api/invitations/incoming`, {
        headers: { Authorization: 'Bearer token-other' },
      });
      assert(res.status === 200, 'User C receives HTTP 200');
      const body: any = await res.json();
      assert(body.data.length === 1, 'User C only receives their own invitation');
      assert(body.data[0].id === ID.invOther, 'User C does not see User B invitation');
    }

    // 1.4 User with unconfirmed email receives 403 FORBIDDEN
    {
      const res = await fetch(`${baseUrl}/api/invitations/incoming`, {
        headers: { Authorization: 'Bearer token-unconfirmed' },
      });
      assert(res.status === 403, 'Unconfirmed email user is forbidden from querying incoming invites');
      const body: any = await res.json();
      assert(body.error?.code === 'FORBIDDEN', 'Error code is FORBIDDEN');
    }

    // -----------------------------------------------------------------------
    // Section 2: POST /api/invitations/:invitationId/accept Acceptance
    // -----------------------------------------------------------------------
    console.log('\n--- 2. Acceptance: POST /api/invitations/:invitationId/accept ---');

    // 2.1 Unverified email user cannot accept invitation (HTTP 403)
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invUnconfirmed}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-unconfirmed' },
      });
      assert(res.status === 403, 'Unverified email cannot accept invitation (HTTP 403)');
      const body: any = await res.json();
      assert(body.error?.code === 'FORBIDDEN', 'Error code is FORBIDDEN');
      assert(body.error?.message?.includes('verified'), 'Error message states email must be verified');
    }

    // 2.2 Mismatched email cannot accept invitation (HTTP 403)
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invValidRecipient}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-other' }, // User C trying to accept User B's invite
      });
      assert(res.status === 403, 'Mismatched email cannot accept invitation (HTTP 403)');
      const body: any = await res.json();
      assert(body.error?.code === 'FORBIDDEN', 'Error code is FORBIDDEN');
      assert(body.error?.message?.includes('different email'), 'Error explains email does not match');
    }

    // 2.3 Expired invitation rejection (HTTP 410)
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invExpiredRecipient}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 410, 'Expired invitation returns HTTP 410 INVITATION_EXPIRED');
      const body: any = await res.json();
      assert(body.error?.code === 'INVITATION_EXPIRED', 'Error code is INVITATION_EXPIRED');
    }

    // 2.4 Revoked invitation rejection (HTTP 409)
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invRevoked}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 409, 'Revoked invitation returns HTTP 409 INVITATION_ALREADY_USED');
      const body: any = await res.json();
      assert(body.error?.code === 'INVITATION_ALREADY_USED', 'Error code is INVITATION_ALREADY_USED');
    }

    // 2.5 Closed circle invitation rejection (HTTP 400)
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invClosedCircle}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 400, 'Invitation in closed circle returns HTTP 400 CIRCLE_CLOSED');
      const body: any = await res.json();
      assert(body.error?.code === 'CIRCLE_CLOSED', 'Error code is CIRCLE_CLOSED');
    }

    // 2.6 Legitimate acceptance by verified intended recipient succeeds
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invValidRecipient}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 200, 'Verified recipient successfully accepts invitation (HTTP 200)');
      const body: any = await res.json();
      assert(body.success === true, 'Response success is true');
      assert(body.data?.circleId === ID.circleActive, 'Returns correct joined circleId');
      assert(body.data?.role === 'FAMILY_MEMBER', 'Returns assigned role FAMILY_MEMBER');

      // Verify DB state updates
      const updatedInv = mockState.invitations.find((i) => i.id === ID.invValidRecipient);
      assert(updatedInv?.status === 'ACCEPTED', 'Invitation status updated to ACCEPTED in DB');

      const newMember = mockState.members.find(
        (m) => m.circle_id === ID.circleActive && m.user_id === ID.userRecipient
      );
      assert(newMember !== undefined, 'New member row added to circle_members');
      assert(newMember?.role === 'FAMILY_MEMBER', 'New member assigned correct role');

      const audit = mockState.auditLogs.find((a) => a.action === 'INVITATION_ACCEPTED');
      assert(audit !== undefined, 'Audit log recorded for INVITATION_ACCEPTED');
    }

    // 2.7 Duplicate acceptance is safely rejected (single-use guarantee)
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invValidRecipient}/accept`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 409, 'Duplicate acceptance is rejected with HTTP 409');
      const body: any = await res.json();
      assert(body.error?.code === 'INVITATION_ALREADY_USED', 'Error code is INVITATION_ALREADY_USED');
    }

    // -----------------------------------------------------------------------
    // Section 3: POST /api/invitations/:invitationId/reject Decline
    // -----------------------------------------------------------------------
    console.log('\n--- 3. Decline: POST /api/invitations/:invitationId/reject ---');

    // Create a fresh pending invite for testing decline
    mockState.invitations.push({
      id: ID.invToDecline,
      circle_id: ID.circleActive,
      email: 'recipient@kinova.test',
      role: 'HELPER',
      status: 'PENDING',
      token_hash: crypto.createHash('sha256').update('decline-token').digest('hex'),
      invited_by: ID.userOwner,
      expires_at: new Date(Date.now() + 7 * 86400000),
      created_at: new Date(),
      updated_at: new Date(),
    });

    // 3.1 Mismatched user cannot decline someone else's invitation
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invToDecline}/reject`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-other' },
      });
      assert(res.status === 403, 'Mismatched user cannot decline invitation (HTTP 403)');
      const body: any = await res.json();
      assert(body.error?.code === 'FORBIDDEN', 'Error code is FORBIDDEN');
    }

    // 3.2 Intended recipient successfully declines invitation
    {
      const res = await fetch(`${baseUrl}/api/invitations/${ID.invToDecline}/reject`, {
        method: 'POST',
        headers: { Authorization: 'Bearer token-recipient' },
      });
      assert(res.status === 200, 'Intended recipient successfully declines invitation (HTTP 200)');
      const body: any = await res.json();
      assert(body.success === true, 'Response success is true');

      const declinedInv = mockState.invitations.find((i) => i.id === ID.invToDecline);
      assert(declinedInv?.status === 'REJECTED', 'Invitation status updated to REJECTED');

      const audit = mockState.auditLogs.find((a) => a.action === 'INVITATION_REJECTED');
      assert(audit !== undefined, 'Audit log recorded for INVITATION_REJECTED');
    }

    // -----------------------------------------------------------------------
    // Section 4: Web API Client Contract Invariants
    // -----------------------------------------------------------------------
    console.log('\n--- 4. Web API Client Methods ---');

    const { api } = await import('../apps/web/src/lib/api.js');
    assert(typeof api.invitations.listIncoming === 'function', 'api.invitations.listIncoming is defined');
    assert(typeof api.invitations.acceptById === 'function', 'api.invitations.acceptById is defined');
    assert(typeof api.invitations.rejectById === 'function', 'api.invitations.rejectById is defined');
    assert(typeof api.invitations.preview === 'function', 'api.invitations.preview is preserved');
    assert(typeof api.invitations.accept === 'function', 'api.invitations.accept (token-based) is preserved');
    assert(typeof api.invitations.reject === 'function', 'api.invitations.reject (token-based) is preserved');

    // -----------------------------------------------------------------------
    // Section 5: Frontend Component Invariants
    // -----------------------------------------------------------------------
    console.log('\n--- 5. Frontend Component Invariants ---');

    const incomingListMod = await import('../apps/web/src/components/IncomingInvitationsList.js');
    assert(incomingListMod.default !== undefined, 'IncomingInvitationsList component imported cleanly');

    const invitationsPageMod = await import('../apps/web/src/pages/InvitationsPage.js');
    assert(invitationsPageMod.default !== undefined, 'InvitationsPage component imported cleanly');
    assert(typeof invitationsPageMod.getInvitationStatusBadge === 'function', 'getInvitationStatusBadge is exported');

    const circleOverviewMod = await import('../apps/web/src/components/CircleOverview.js');
    assert(circleOverviewMod.default !== undefined, 'CircleOverview component imported cleanly');
  } finally {
    server.close();
  }

  console.log('\n================================================================');
  console.log(`Test Results: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
