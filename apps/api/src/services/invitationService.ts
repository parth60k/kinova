import crypto from 'node:crypto';
import { pool } from '../db/client.js';
import {
  type InvitableRole,
  type InvitationStatus,
  type CircleInvitation,
  type InvitationDetailsResponse,
  type IncomingInvitation,
} from '@kinova/shared';

export interface CreateInvitationResult {
  invitation: CircleInvitation;
  token: string; // Plaintext token returned only once
}

export interface AcceptInvitationResult {
  circleId: string;
  role: InvitableRole;
}

/**
 * Persists an EXPIRED status update and audit log in a dedicated committed transaction.
 * Ensures the expiration state is not rolled back when an accept or preview attempt errors out.
 */
export async function markInvitationExpired(
  circleId: string,
  invitationId: string,
  actorId: string | null,
  actorLabel: string
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updateRes = await client.query(
      `UPDATE circle_invitations
       SET status = 'EXPIRED'
       WHERE id = $1 AND status = 'PENDING'`,
      [invitationId]
    );
    if (updateRes.rowCount && updateRes.rowCount > 0) {
      await client.query(
        `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
         VALUES ($1, $2, $3, 'INVITATION_EXPIRED', 'invitation', $4, $5)`,
        [circleId, actorId, actorLabel, invitationId, JSON.stringify({ reason: 'Invitation expired past validity window' })]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Creates a cryptographically secure circle invitation.
 * - Generates 32 bytes of secure entropy (64 hex characters).
 * - Stores ONLY the SHA-256 hash in the database.
 * - Plaintext token is returned once to the caller.
 * - Enforces case-insensitive email uniqueness on pending invitations.
 * - Validates that the invited user is not already an active member of the circle.
 * - Lock hierarchy: Circle (1) -> Invitation (2) -> Member (3) -> Audit -> Commit.
 * - Transactionally records a MEMBER_INVITED audit log (omitting raw email).
 */
export async function createInvitation(
  circleId: string,
  actorId: string,
  actorEmail: string | null,
  input: { email: string; role: InvitableRole }
): Promise<CreateInvitationResult> {
  const normalizedEmail = input.email.trim().toLowerCase();

  // Generate 256 bits of cryptographically secure random entropy
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock circle FOR UPDATE
    const circleRes = await client.query(
      'SELECT id, status FROM circles WHERE id = $1 FOR UPDATE',
      [circleId]
    );
    if (circleRes.rows.length === 0) {
      const err = new Error('Care circle not found');
      (err as unknown as { code: string }).code = 'CIRCLE_NOT_FOUND';
      throw err;
    }
    if (circleRes.rows[0].status !== 'ACTIVE') {
      const err = new Error('This operation cannot be performed on a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    // 2. Verify invited email is not already an active member of this circle
    const existingMember = await client.query(
      `SELECT cm.id
       FROM circle_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.circle_id = $1 AND lower(u.email) = $2 AND cm.status = 'ACTIVE'`,
      [circleId, normalizedEmail]
    );
    if (existingMember.rows.length > 0) {
      const err = new Error('User with this email is already an active member of this care circle');
      (err as unknown as { code: string }).code = 'ALREADY_A_MEMBER';
      throw err;
    }

    // 3. Verify no pending invitation exists for this email in this circle
    const existingInvite = await client.query(
      `SELECT id, expires_at
       FROM circle_invitations
       WHERE circle_id = $1 AND lower(email) = $2 AND status = 'PENDING'
       FOR UPDATE`,
      [circleId, normalizedEmail]
    );

    if (existingInvite.rows.length > 0) {
      const row = existingInvite.rows[0];
      const expiry = new Date(row.expires_at).getTime();
      if (expiry > Date.now()) {
        const err = new Error('An active invitation is already pending for this email address');
        (err as unknown as { code: string }).code = 'INVITATION_ALREADY_PENDING';
        throw err;
      } else {
        // Expire the stale pending invitation within this transaction
        await client.query(
          `UPDATE circle_invitations SET status = 'EXPIRED' WHERE id = $1`,
          [row.id]
        );
        const actorLabel = actorEmail || 'Owner';
        await client.query(
          `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
           VALUES ($1, $2, $3, 'INVITATION_EXPIRED', 'invitation', $4, $5)`,
          [circleId, actorId, actorLabel, row.id, JSON.stringify({ reason: 'Superseded by new invitation' })]
        );
      }
    }

    // 4. Insert invitation (expires in 7 days per PRD §5.1)
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const insertRes = await client.query(
      `INSERT INTO circle_invitations (circle_id, email, role, token_hash, status, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, 'PENDING', $5, $6)
       RETURNING id, circle_id, email, role, status, invited_by, expires_at, created_at`,
      [circleId, normalizedEmail, input.role, tokenHash, actorId, expiresAt.toISOString()]
    );

    const inv = insertRes.rows[0];

    // 5. Transactional audit log - sanitized: omitting raw email
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEMBER_INVITED', 'invitation', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        inv.id,
        JSON.stringify({
          changedFields: ['invitation'],
          role: input.role,
        }),
      ]
    );

    await client.query('COMMIT');

    const invitation: CircleInvitation = {
      id: inv.id,
      circleId: inv.circle_id,
      email: inv.email,
      role: inv.role as InvitableRole,
      status: inv.status as InvitationStatus,
      invitedBy: inv.invited_by,
      expiresAt: inv.expires_at.toISOString ? inv.expires_at.toISOString() : String(inv.expires_at),
      createdAt: inv.created_at.toISOString ? inv.created_at.toISOString() : String(inv.created_at),
    };

    return { invitation, token };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Retrieves pending invitations for a circle.
 * Only OWNER can view invitations (verified via requireCirclePermission('view_member_directory_full')).
 * Token hashes are NEVER returned.
 */
export async function getPendingInvitations(circleId: string): Promise<CircleInvitation[]> {
  const result = await pool.query(
    `SELECT id, circle_id, email, role, status, invited_by, expires_at, created_at
     FROM circle_invitations
     WHERE circle_id = $1 AND status = 'PENDING'
     ORDER BY created_at DESC`,
    [circleId]
  );

  return result.rows.map(r => ({
    id: r.id,
    circleId: r.circle_id,
    email: r.email,
    role: r.role as InvitableRole,
    status: r.status as InvitationStatus,
    invitedBy: r.invited_by,
    expiresAt: r.expires_at.toISOString ? r.expires_at.toISOString() : String(r.expires_at),
    createdAt: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/**
 * Revokes a pending invitation.
 * - OWNER only.
 * - Lock hierarchy: Circle (1) -> Invitation (2).
 * - Sets status = 'REVOKED'.
 * - Records transactional INVITATION_REVOKED audit log (omitting raw email).
 */
export async function revokeInvitation(
  circleId: string,
  invitationId: string,
  actorId: string,
  actorEmail: string | null
): Promise<CircleInvitation> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock circle FOR UPDATE
    const circleRes = await client.query(
      'SELECT id, status FROM circles WHERE id = $1 FOR UPDATE',
      [circleId]
    );
    if (circleRes.rows.length === 0) {
      const err = new Error('Care circle not found');
      (err as unknown as { code: string }).code = 'CIRCLE_NOT_FOUND';
      throw err;
    }
    if (circleRes.rows[0].status !== 'ACTIVE') {
      const err = new Error('This operation cannot be performed on a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    // 2. Lock invitation FOR UPDATE
    const inviteRes = await client.query(
      `SELECT id, circle_id, email, role, status, invited_by, expires_at, created_at
       FROM circle_invitations
       WHERE id = $1 AND circle_id = $2
       FOR UPDATE`,
      [invitationId, circleId]
    );

    if (inviteRes.rows.length === 0) {
      const err = new Error('Invitation not found');
      (err as unknown as { code: string }).code = 'INVITATION_NOT_FOUND';
      throw err;
    }

    const invite = inviteRes.rows[0];
    if (invite.status !== 'PENDING') {
      const err = new Error(`Cannot revoke an invitation with status '${invite.status}'`);
      (err as unknown as { code: string }).code = 'INVITATION_NOT_PENDING';
      throw err;
    }

    // 3. Update status = 'REVOKED'
    const updateRes = await client.query(
      `UPDATE circle_invitations
       SET status = 'REVOKED'
       WHERE id = $1 AND status = 'PENDING'
       RETURNING id, circle_id, email, role, status, invited_by, expires_at, created_at`,
      [invitationId]
    );
    if (updateRes.rowCount !== 1) {
      throw new Error('Failed to revoke invitation: state changed');
    }
    const updated = updateRes.rows[0];

    // 4. Audit log - sanitized: omitting raw email
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'INVITATION_REVOKED', 'invitation', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        invitationId,
        JSON.stringify({
          changedFields: ['status'],
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: updated.id,
      circleId: updated.circle_id,
      email: updated.email,
      role: updated.role as InvitableRole,
      status: updated.status as InvitationStatus,
      invitedBy: updated.invited_by,
      expiresAt: updated.expires_at.toISOString ? updated.expires_at.toISOString() : String(updated.expires_at),
      createdAt: updated.created_at.toISOString ? updated.created_at.toISOString() : String(updated.created_at),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Public preview of invitation details via plaintext token.
 * Minimized data exposure:
 * - Omits internal ID
 * - Omits care recipient name
 * - Omits raw invited email
 * - Rejects non-pending, expired, or closed circle invitations
 */
export async function getInvitationByToken(token: string): Promise<InvitationDetailsResponse> {
  const tokenHash = crypto.createHash('sha256').update(token.trim().toLowerCase()).digest('hex');

  const res = await pool.query(
    `SELECT
       ci.id, ci.circle_id, ci.role, ci.status, ci.expires_at,
       c.name AS circle_name, c.status AS circle_status
     FROM circle_invitations ci
     JOIN circles c ON c.id = ci.circle_id
     WHERE ci.token_hash = $1`,
    [tokenHash]
  );

  if (res.rows.length === 0) {
    const err = new Error('Invalid or unknown invitation token');
    (err as unknown as { code: string }).code = 'INVITATION_NOT_FOUND';
    throw err;
  }

  const row = res.rows[0];

  if (row.circle_status !== 'ACTIVE') {
    const err = new Error('This care circle is closed');
    (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
    throw err;
  }

  if (row.status !== 'PENDING') {
    const err = new Error(`Invitation is no longer pending (${row.status.toLowerCase()})`);
    (err as unknown as { code: string }).code = 'INVITATION_NOT_PENDING';
    throw err;
  }

  const isExpired = new Date(row.expires_at).getTime() <= Date.now();
  if (isExpired) {
    // Persist expiration status and audit log
    await markInvitationExpired(row.circle_id, row.id, null, 'Public Preview');
    const err = new Error('This invitation has expired');
    (err as unknown as { code: string }).code = 'INVITATION_EXPIRED';
    throw err;
  }

  return {
    circleName: row.circle_name,
    role: row.role as InvitableRole,
    expiresAt: row.expires_at.toISOString ? row.expires_at.toISOString() : String(row.expires_at),
  };
}

/**
 * Retrieves incoming pending invitations addressed to the authenticated user's email.
 * - Only pending, unexpired invitations are returned.
 * - Circle must be in ACTIVE status.
 * - Sensitive token hashes are NEVER returned.
 */
export async function getIncomingInvitations(userEmail: string): Promise<IncomingInvitation[]> {
  const normalizedEmail = userEmail.trim().toLowerCase();

  const res = await pool.query(
    `SELECT
       ci.id, ci.circle_id, ci.role, ci.status, ci.expires_at, ci.created_at,
       c.name AS circle_name, c.recipient_name,
       u.display_name AS inviter_name
     FROM circle_invitations ci
     JOIN circles c ON c.id = ci.circle_id
     JOIN users u ON u.id = ci.invited_by
     WHERE lower(ci.email) = $1
       AND ci.status = 'PENDING'
       AND ci.expires_at > NOW()
       AND c.status = 'ACTIVE'
     ORDER BY ci.created_at DESC`,
    [normalizedEmail]
  );

  return res.rows.map((r) => ({
    id: r.id,
    circleId: r.circle_id,
    circleName: r.circle_name,
    recipientName: r.recipient_name,
    role: r.role as InvitableRole,
    status: r.status as InvitationStatus,
    inviterName: r.inviter_name || 'Circle Owner',
    inviterDisplayName: r.inviter_name || 'Circle Owner',
    expiresAt: r.expires_at.toISOString ? r.expires_at.toISOString() : String(r.expires_at),
    createdAt: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/**
 * Shared core implementation for accepting a circle invitation.
 * Supports discovery either via public plaintext token OR via authenticated invitationId.
 * Preserves 100% of the transactional lock hierarchy, email verification,
 * single-use guarantee, and audit logging.
 */
async function executeAcceptInvitation(
  target: { token?: string; invitationId?: string },
  userId: string,
  userEmail: string | null,
  isEmailVerified: boolean
): Promise<AcceptInvitationResult> {
  const client = await pool.connect();
  try {
    let prelimRes;
    let tokenHash: string | null = null;

    if (target.token) {
      tokenHash = crypto.createHash('sha256').update(target.token.trim().toLowerCase()).digest('hex');
      prelimRes = await client.query(
        `SELECT id, circle_id FROM circle_invitations WHERE token_hash = $1`,
        [tokenHash]
      );
    } else if (target.invitationId) {
      prelimRes = await client.query(
        `SELECT id, circle_id FROM circle_invitations WHERE id = $1`,
        [target.invitationId]
      );
    } else {
      throw new Error('Either token or invitationId must be provided');
    }

    if (prelimRes.rows.length === 0) {
      const err = new Error('Invalid or unknown invitation');
      (err as unknown as { code: string }).code = 'INVITATION_NOT_FOUND';
      throw err;
    }
    const discoveredCircleId = prelimRes.rows[0].circle_id;
    const invitationId = prelimRes.rows[0].id;

    await client.query('BEGIN');

    // 1. Lock circle FOR UPDATE
    const circleRes = await client.query(
      'SELECT id, status FROM circles WHERE id = $1 FOR UPDATE',
      [discoveredCircleId]
    );
    if (circleRes.rows.length === 0) {
      const err = new Error('Care circle not found');
      (err as unknown as { code: string }).code = 'CIRCLE_NOT_FOUND';
      throw err;
    }
    if (circleRes.rows[0].status !== 'ACTIVE') {
      const err = new Error('Cannot accept invitation to a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    // 2. Lock invitation FOR UPDATE
    const inviteRes = await client.query(
      `SELECT id, circle_id, email, role, status, expires_at
       FROM circle_invitations
       WHERE id = $1
       FOR UPDATE`,
      [invitationId]
    );

    if (inviteRes.rows.length === 0) {
      const err = new Error('Invalid or unknown invitation');
      (err as unknown as { code: string }).code = 'INVITATION_NOT_FOUND';
      throw err;
    }

    const invite = inviteRes.rows[0];

    // Check expiration - separate dedicated committed transaction so expiration persists
    const isExpired = new Date(invite.expires_at).getTime() <= Date.now() || invite.status === 'EXPIRED';
    if (isExpired) {
      await client.query('ROLLBACK');
      const actorLabel = userEmail || 'Invited User';
      await markInvitationExpired(discoveredCircleId, invite.id, userId, actorLabel);

      const err = new Error('This invitation has expired');
      (err as unknown as { code: string }).code = 'INVITATION_EXPIRED';
      throw err;
    }

    if (invite.status !== 'PENDING') {
      const err = new Error(`This invitation has already been ${invite.status.toLowerCase()}`);
      (err as unknown as { code: string }).code = 'INVITATION_ALREADY_USED';
      throw err;
    }

    // Email verification check (P0 security requirement)
    if (!isEmailVerified) {
      const err = new Error('Email address must be verified with authentication provider to accept invitations');
      (err as unknown as { code: string }).code = 'EMAIL_NOT_VERIFIED';
      throw err;
    }

    if (!userEmail) {
      const err = new Error('Authenticated user does not have a verified email address');
      (err as unknown as { code: string }).code = 'EMAIL_NOT_VERIFIED';
      throw err;
    }

    // Email ownership check: normalized case-insensitive comparison
    const normalizedUserEmail = userEmail.trim().toLowerCase();
    const normalizedInviteEmail = invite.email.trim().toLowerCase();
    if (normalizedUserEmail !== normalizedInviteEmail) {
      const err = new Error('This invitation was sent to a different email address');
      (err as unknown as { code: string }).code = 'EMAIL_MISMATCH';
      throw err;
    }

    // 3. Verify user is not already an active member of this circle
    const existingMember = await client.query(
      `SELECT id FROM circle_members
       WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'
       FOR UPDATE`,
      [discoveredCircleId, userId]
    );

    if (existingMember.rows.length > 0) {
      const err = new Error('You are already an active member of this care circle');
      (err as unknown as { code: string }).code = 'ALREADY_A_MEMBER';
      throw err;
    }

    // 4. Insert or reactivate active membership
    const memberRes = await client.query(
      `INSERT INTO circle_members (circle_id, user_id, role, identity_type, status)
       VALUES ($1, $2, $3, 'STANDARD', 'ACTIVE')
       ON CONFLICT (circle_id, user_id) DO UPDATE
       SET role = EXCLUDED.role, status = 'ACTIVE', updated_at = NOW()
       RETURNING id, role`,
      [discoveredCircleId, userId, invite.role]
    );
    const newMember = memberRes.rows[0];

    // 5. Update invitation status to ACCEPTED
    const updateInviteRes = await client.query(
      `UPDATE circle_invitations
       SET status = 'ACCEPTED'
       WHERE id = $1 AND status = 'PENDING'`,
      [invite.id]
    );
    if (updateInviteRes.rowCount !== 1) {
      throw new Error('Failed to update invitation status to ACCEPTED');
    }

    // 6. Transactional audit log - sanitized: omitting raw email
    const actorLabel = userEmail || 'Member';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'INVITATION_ACCEPTED', 'invitation', $4, $5)`,
      [
        discoveredCircleId,
        userId,
        actorLabel,
        invite.id,
        JSON.stringify({
          changedFields: ['status'],
          memberId: newMember.id,
          role: invite.role,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      circleId: discoveredCircleId,
      role: invite.role as InvitableRole,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Accepts a circle invitation using the single-use token.
 */
export async function acceptInvitation(
  token: string,
  userId: string,
  userEmail: string | null,
  isEmailVerified: boolean
): Promise<AcceptInvitationResult> {
  return executeAcceptInvitation({ token }, userId, userEmail, isEmailVerified);
}

/**
 * Accepts a circle invitation by invitation ID for an authenticated recipient.
 * Verifies email ownership and confirmed status.
 */
export async function acceptInvitationById(
  invitationId: string,
  userId: string,
  userEmail: string | null,
  isEmailVerified: boolean
): Promise<AcceptInvitationResult> {
  return executeAcceptInvitation({ invitationId }, userId, userEmail, isEmailVerified);
}

/**
 * Shared core implementation for rejecting or declining an invitation.
 * Supports rejection via public token OR authenticated decline by invitation ID.
 */
async function executeRejectInvitation(
  target: { token?: string; invitationId?: string },
  userId?: string | null,
  userEmail?: string | null
): Promise<{ success: boolean; message: string }> {
  const client = await pool.connect();
  try {
    let prelimRes;

    if (target.token) {
      const tokenHash = crypto.createHash('sha256').update(target.token.trim().toLowerCase()).digest('hex');
      prelimRes = await client.query(
        `SELECT id, circle_id FROM circle_invitations WHERE token_hash = $1`,
        [tokenHash]
      );
    } else if (target.invitationId) {
      prelimRes = await client.query(
        `SELECT id, circle_id FROM circle_invitations WHERE id = $1`,
        [target.invitationId]
      );
    } else {
      throw new Error('Either token or invitationId must be provided');
    }

    if (prelimRes.rows.length === 0) {
      const err = new Error('Invalid or unknown invitation');
      (err as unknown as { code: string }).code = 'INVITATION_NOT_FOUND';
      throw err;
    }
    const discoveredCircleId = prelimRes.rows[0].circle_id;
    const invitationId = prelimRes.rows[0].id;

    await client.query('BEGIN');

    // 1. Lock Circle FOR UPDATE
    const circleRes = await client.query(
      'SELECT id, status FROM circles WHERE id = $1 FOR UPDATE',
      [discoveredCircleId]
    );
    if (circleRes.rows.length === 0) {
      const err = new Error('Care circle not found');
      (err as unknown as { code: string }).code = 'CIRCLE_NOT_FOUND';
      throw err;
    }

    // 2. Lock Invitation FOR UPDATE
    const inviteRes = await client.query(
      `SELECT id, circle_id, email, status, expires_at
       FROM circle_invitations
       WHERE id = $1
       FOR UPDATE`,
      [invitationId]
    );

    if (inviteRes.rows.length === 0) {
      const err = new Error('Invalid invitation or invitation is no longer pending');
      (err as unknown as { code: string }).code = 'INVITATION_NOT_PENDING';
      throw err;
    }

    const invite = inviteRes.rows[0];

    // If declining by invitationId with userEmail, ensure the recipient matches
    if (userEmail) {
      const normalizedUserEmail = userEmail.trim().toLowerCase();
      const normalizedInviteEmail = invite.email.trim().toLowerCase();
      if (normalizedUserEmail !== normalizedInviteEmail) {
        const err = new Error('You can only decline invitations addressed to your email');
        (err as unknown as { code: string }).code = 'FORBIDDEN';
        throw err;
      }
    }

    // Check expiry
    const isExpired = new Date(invite.expires_at).getTime() <= Date.now() || invite.status === 'EXPIRED';
    if (isExpired) {
      await client.query('ROLLBACK');
      await markInvitationExpired(discoveredCircleId, invite.id, userId || null, userEmail || 'Recipient');

      const err = new Error('This invitation has expired');
      (err as unknown as { code: string }).code = 'INVITATION_EXPIRED';
      throw err;
    }

    if (invite.status !== 'PENDING') {
      const err = new Error(`Cannot decline an invitation with status '${invite.status}'`);
      (err as unknown as { code: string }).code = 'INVITATION_NOT_PENDING';
      throw err;
    }

    // 3. Update status = 'REJECTED'
    const updateRes = await client.query(
      `UPDATE circle_invitations
       SET status = 'REJECTED'
       WHERE id = $1 AND status = 'PENDING'`,
      [invite.id]
    );
    if (updateRes.rowCount !== 1) {
      throw new Error('Failed to update invitation status to REJECTED');
    }

    // 4. Audit log with actor_id and actor_label
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'INVITATION_REJECTED', 'invitation', $4, $5)`,
      [
        discoveredCircleId,
        userId || null,
        userEmail || 'Recipient',
        invite.id,
        JSON.stringify({
          changedFields: ['status'],
        }),
      ]
    );

    await client.query('COMMIT');

    return { success: true, message: 'Invitation declined successfully' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Rejects or declines an invitation using the plaintext token.
 */
export async function rejectInvitation(token: string): Promise<{ success: boolean; message: string }> {
  return executeRejectInvitation({ token });
}

/**
 * Rejects or declines an invitation by invitation ID for an authenticated recipient.
 * Verifies email ownership.
 */
export async function rejectInvitationById(
  invitationId: string,
  userId: string,
  userEmail: string | null
): Promise<{ success: boolean; message: string }> {
  return executeRejectInvitation({ invitationId }, userId, userEmail);
}
