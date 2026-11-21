import { pool } from '../db/client.js';
import {
  can,
  getRoleCapabilities,
  type Circle,
  type CircleListItem,
  type CircleDetailsResponse,
  type CircleMemberSummary,
  type CircleMember,
  type CircleRole,
  type CircleStatus,
  type MemberIdentityType,
  type CircleMemberStatus,
  type InvitableRole,
  type InvitationStatus,
  type OwnershipTransferOffer,
  type OwnershipTransferStatus,
  type CreateCircleInput,
} from '@kinova/shared';

export interface CreateCircleResult {
  circle: Circle;
  myRole: CircleRole;
}

/**
 * Creates a care circle and establishes the creator as the initial OWNER in an atomic transaction.
 * Enforces PRD §5.1: The circle creator becomes Owner in the same transaction as circle creation.
 */
export async function createCircle(
  userId: string,
  userEmail: string | null,
  input: CreateCircleInput
): Promise<CreateCircleResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Insert circle
    const circleRes = await client.query(
      `INSERT INTO circles (name, recipient_name, status)
       VALUES ($1, $2, 'ACTIVE')
       RETURNING id, name, recipient_name, status, created_at, updated_at`,
      [input.name.trim(), input.recipientName.trim()]
    );
    const cRow = circleRes.rows[0];

    // 2. Insert creator as OWNER
    await client.query(
      `INSERT INTO circle_members (circle_id, user_id, role, identity_type, status)
       VALUES ($1, $2, 'OWNER', 'STANDARD', 'ACTIVE')`,
      [cRow.id, userId]
    );

    // 3. Record audit entry
    const actorLabel = userEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'CIRCLE_CREATED', 'circle', $4, $5)`,
      [cRow.id, userId, actorLabel, cRow.id, JSON.stringify({ name: cRow.name, recipientName: cRow.recipient_name })]
    );

    await client.query('COMMIT');

    const circle: Circle = {
      id: cRow.id,
      name: cRow.name,
      recipientName: cRow.recipient_name,
      status: cRow.status as CircleStatus,
      createdAt: cRow.created_at.toISOString ? cRow.created_at.toISOString() : String(cRow.created_at),
      updatedAt: cRow.updated_at.toISOString ? cRow.updated_at.toISOString() : String(cRow.updated_at),
    };

    return { circle, myRole: 'OWNER' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Retrieves all circles where the given user holds an active membership.
 */
export async function getUserCircles(userId: string): Promise<CircleListItem[]> {
  const result = await pool.query(
    `SELECT
       c.id, c.name, c.recipient_name, c.status, cm.role AS my_role, cm.joined_at,
       (SELECT COUNT(*) FROM circle_members cm2 WHERE cm2.circle_id = c.id AND cm2.status = 'ACTIVE') AS member_count
     FROM circle_members cm
     JOIN circles c ON c.id = cm.circle_id
     WHERE cm.user_id = $1 AND cm.status = 'ACTIVE'
     ORDER BY cm.joined_at DESC`,
    [userId]
  );

  return result.rows.map(row => ({
    id: row.id,
    name: row.name,
    recipientName: row.recipient_name,
    status: row.status as CircleStatus,
    myRole: row.my_role as CircleRole,
    memberCount: parseInt(row.member_count, 10),
    joinedAt: row.joined_at.toISOString ? row.joined_at.toISOString() : String(row.joined_at),
  }));
}

/**
 * Retrieves comprehensive circle details with role-specific data filtering (PRD §5, §8).
 * - OWNER: Full member directory (including emails), pending invitations, pending transfer offer.
 * - FAMILY_MEMBER / RECIPIENT: Redacted member summaries (no emails), pending transfer only if proposed owner.
 * - HELPER: Empty member list, no invitations, no transfer info.
 */
export async function getCircleDetails(
  circle: Circle,
  callerRole: CircleRole,
  callerUserId: string
): Promise<CircleDetailsResponse> {
  const capabilities = getRoleCapabilities(callerRole);

  let members: CircleMemberSummary[] = [];
  let pendingInvitations: CircleDetailsResponse['pendingInvitations'] = undefined;
  let pendingTransfer: OwnershipTransferOffer | null | undefined = undefined;

  // 1. Role-specific member directory filtering
  if (can(callerRole, 'view_member_directory_full')) {
    // OWNER sees full member records including emails
    const membersRes = await pool.query(
      `SELECT
         cm.id, cm.circle_id, cm.user_id, cm.role, cm.identity_type, cm.phone_number,
         cm.display_name, cm.status, cm.joined_at, cm.updated_at,
         u.email AS user_email, u.display_name AS user_display_name
       FROM circle_members cm
       LEFT JOIN users u ON u.id = cm.user_id
       WHERE cm.circle_id = $1 AND cm.status = 'ACTIVE'
       ORDER BY
         CASE cm.role
           WHEN 'OWNER' THEN 1
           WHEN 'FAMILY_MEMBER' THEN 2
           WHEN 'HELPER' THEN 3
           WHEN 'RECIPIENT' THEN 4
           ELSE 5
         END, cm.joined_at ASC`,
      [circle.id]
    );

    members = membersRes.rows.map(r => ({
      id: r.id,
      circleId: r.circle_id,
      userId: r.user_id,
      role: r.role as CircleRole,
      identityType: r.identity_type as MemberIdentityType,
      displayName: r.display_name || r.user_display_name || (r.identity_type === 'WHATSAPP_ONLY' ? 'WhatsApp Participant' : 'Member'),
      status: r.status as CircleMemberStatus,
      joinedAt: r.joined_at.toISOString ? r.joined_at.toISOString() : String(r.joined_at),
      updatedAt: r.updated_at.toISOString ? r.updated_at.toISOString() : String(r.updated_at),
      user: r.user_id ? {
        email: r.user_email,
        displayName: r.user_display_name,
      } : undefined,
    } as CircleMember));

    // OWNER sees pending invitations
    const invitesRes = await pool.query(
      `SELECT id, circle_id, email, role, status, invited_by, expires_at, created_at
       FROM circle_invitations
       WHERE circle_id = $1 AND status = 'PENDING'
       ORDER BY created_at DESC`,
      [circle.id]
    );

    pendingInvitations = invitesRes.rows.map(r => ({
      id: r.id,
      circleId: r.circle_id,
      email: r.email,
      role: r.role as InvitableRole,
      status: r.status as InvitationStatus,
      invitedBy: r.invited_by,
      expiresAt: r.expires_at.toISOString ? r.expires_at.toISOString() : String(r.expires_at),
      createdAt: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
    }));

    // OWNER sees pending transfer offer
    const transferRes = await pool.query(
      `SELECT t.id, t.circle_id, t.current_owner_id, t.proposed_owner_id, t.status, t.expires_at, t.created_at,
              u.email AS proposed_email, u.display_name AS proposed_display_name
       FROM ownership_transfer_offers t
       JOIN users u ON u.id = t.proposed_owner_id
       WHERE t.circle_id = $1 AND t.status = 'PENDING'`,
      [circle.id]
    );

    if (transferRes.rows.length > 0) {
      const tr = transferRes.rows[0];
      pendingTransfer = {
        id: tr.id,
        circleId: tr.circle_id,
        currentOwnerId: tr.current_owner_id,
        proposedOwnerId: tr.proposed_owner_id,
        status: tr.status as OwnershipTransferStatus,
        expiresAt: tr.expires_at.toISOString ? tr.expires_at.toISOString() : String(tr.expires_at),
        createdAt: tr.created_at.toISOString ? tr.created_at.toISOString() : String(tr.created_at),
        proposedOwner: {
          email: tr.proposed_email,
          displayName: tr.proposed_display_name,
        },
      };
    } else {
      pendingTransfer = null;
    }

  } else if (can(callerRole, 'view_member_roster_basic')) {
    // FAMILY_MEMBER & RECIPIENT see basic caregiver roster with emails REDACTED
    const membersRes = await pool.query(
      `SELECT
         cm.id, cm.role, cm.identity_type, cm.display_name, cm.joined_at,
         u.display_name AS user_display_name
       FROM circle_members cm
       LEFT JOIN users u ON u.id = cm.user_id
       WHERE cm.circle_id = $1 AND cm.status = 'ACTIVE'
       ORDER BY
         CASE cm.role
           WHEN 'OWNER' THEN 1
           WHEN 'FAMILY_MEMBER' THEN 2
           WHEN 'HELPER' THEN 3
           WHEN 'RECIPIENT' THEN 4
           ELSE 5
         END, cm.joined_at ASC`,
      [circle.id]
    );

    members = membersRes.rows.map(r => ({
      id: r.id,
      role: r.role as CircleRole,
      identityType: r.identity_type as MemberIdentityType,
      displayName: r.display_name || r.user_display_name || (r.identity_type === 'WHATSAPP_ONLY' ? 'WhatsApp Participant' : 'Member'),
      joinedAt: r.joined_at.toISOString ? r.joined_at.toISOString() : String(r.joined_at),
    }));

    // Pending transfer offer is ONLY visible to the designated proposed owner
    const transferRes = await pool.query(
      `SELECT t.id, t.circle_id, t.current_owner_id, t.proposed_owner_id, t.status, t.expires_at, t.created_at,
              u.email AS proposed_email, u.display_name AS proposed_display_name
       FROM ownership_transfer_offers t
       JOIN users u ON u.id = t.proposed_owner_id
       WHERE t.circle_id = $1 AND t.proposed_owner_id = $2 AND t.status = 'PENDING'`,
      [circle.id, callerUserId]
    );

    if (transferRes.rows.length > 0) {
      const tr = transferRes.rows[0];
      pendingTransfer = {
        id: tr.id,
        circleId: tr.circle_id,
        currentOwnerId: tr.current_owner_id,
        proposedOwnerId: tr.proposed_owner_id,
        status: tr.status as OwnershipTransferStatus,
        expiresAt: tr.expires_at.toISOString ? tr.expires_at.toISOString() : String(tr.expires_at),
        createdAt: tr.created_at.toISOString ? tr.created_at.toISOString() : String(tr.created_at),
        proposedOwner: {
          email: tr.proposed_email,
          displayName: tr.proposed_display_name,
        },
      };
    } else {
      pendingTransfer = null;
    }

  } else {
    // HELPER: No access to member directory (canViewBasicMemberRoster is false)
    members = [];
    pendingInvitations = undefined;
    pendingTransfer = undefined;
  }

  return {
    circle,
    myRole: callerRole,
    myUserId: callerUserId,
    capabilities,
    members,
    pendingInvitations,
    pendingTransfer,
  };
}

/**
 * Retrieves member directory for a circle according to the caller's role.
 * - OWNER: Full records with emails.
 * - FAMILY_MEMBER / RECIPIENT: Redacted summaries.
 * - HELPER: Throws permission denied error.
 */
export async function getCircleMembers(
  circleId: string,
  callerRole: CircleRole
): Promise<CircleMemberSummary[]> {
  if (!can(callerRole, 'view_member_roster_basic')) {
    const error = new Error('Insufficient permissions to view member directory');
    (error as unknown as { code: string }).code = 'FORBIDDEN';
    throw error;
  }

  if (can(callerRole, 'view_member_directory_full')) {
    const res = await pool.query(
      `SELECT
         cm.id, cm.circle_id, cm.user_id, cm.role, cm.identity_type, cm.phone_number,
         cm.display_name, cm.status, cm.joined_at, cm.updated_at,
         u.email AS user_email, u.display_name AS user_display_name
       FROM circle_members cm
       LEFT JOIN users u ON u.id = cm.user_id
       WHERE cm.circle_id = $1 AND cm.status = 'ACTIVE'
       ORDER BY cm.joined_at ASC`,
      [circleId]
    );

    return res.rows.map(r => ({
      id: r.id,
      circleId: r.circle_id,
      userId: r.user_id,
      role: r.role as CircleRole,
      identityType: r.identity_type as MemberIdentityType,
      displayName: r.display_name || r.user_display_name || (r.identity_type === 'WHATSAPP_ONLY' ? 'WhatsApp Participant' : 'Member'),
      status: r.status as CircleMemberStatus,
      joinedAt: r.joined_at.toISOString ? r.joined_at.toISOString() : String(r.joined_at),
      updatedAt: r.updated_at.toISOString ? r.updated_at.toISOString() : String(r.updated_at),
      user: r.user_id ? {
        email: r.user_email,
        displayName: r.user_display_name,
      } : undefined,
    } as CircleMember));
  }

  // Redacted summaries for non-owners
  const res = await pool.query(
    `SELECT
       cm.id, cm.role, cm.identity_type, cm.display_name, cm.joined_at,
       u.display_name AS user_display_name
     FROM circle_members cm
     LEFT JOIN users u ON u.id = cm.user_id
     WHERE cm.circle_id = $1 AND cm.status = 'ACTIVE'
     ORDER BY cm.joined_at ASC`,
    [circleId]
  );

  return res.rows.map(r => ({
    id: r.id,
    role: r.role as CircleRole,
    identityType: r.identity_type as MemberIdentityType,
    displayName: r.display_name || r.user_display_name || (r.identity_type === 'WHATSAPP_ONLY' ? 'WhatsApp Participant' : 'Member'),
    joinedAt: r.joined_at.toISOString ? r.joined_at.toISOString() : String(r.joined_at),
  }));
}

/**
 * Updates a circle's name and/or recipient name.
 * Executes in a transaction with row locking FOR UPDATE.
 * Strictly requires status = 'ACTIVE' on the UPDATE clause to close race conditions.
 * Inserts a transactional CIRCLE_UPDATED audit log recording changed fields.
 */
export async function updateCircle(
  circleId: string,
  actorId: string,
  actorEmail: string | null,
  input: { name?: string; recipientName?: string }
): Promise<Circle> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Row lock the circle FOR UPDATE to serialize concurrent operations
    const lockRes = await client.query(
      `SELECT id, name, recipient_name, status, created_at, updated_at
       FROM circles
       WHERE id = $1
       FOR UPDATE`,
      [circleId]
    );

    if (lockRes.rows.length === 0) {
      const err = new Error('Care circle not found');
      (err as unknown as { code: string }).code = 'CIRCLE_NOT_FOUND';
      throw err;
    }

    const currentCircle = lockRes.rows[0];
    if (currentCircle.status !== 'ACTIVE') {
      const err = new Error('This operation cannot be performed on a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    const updates: string[] = [];
    const values: unknown[] = [];
    let paramIdx = 1;
    const changedFields: string[] = [];

    if (input.name !== undefined && input.name.trim() !== currentCircle.name) {
      const newName = input.name.trim();
      updates.push(`name = $${paramIdx++}`);
      values.push(newName);
      changedFields.push('name');
    }

    if (input.recipientName !== undefined && input.recipientName.trim() !== currentCircle.recipient_name) {
      const newRecipient = input.recipientName.trim();
      updates.push(`recipient_name = $${paramIdx++}`);
      values.push(newRecipient);
      changedFields.push('recipientName');
    }

    let updatedCircleRow = currentCircle;

    if (updates.length > 0) {
      updates.push(`updated_at = NOW()`);
      values.push(circleId);
      const circleIdParam = `$${paramIdx++}`;

      // Enforce status = 'ACTIVE' directly in the UPDATE predicate
      const updateRes = await client.query(
        `UPDATE circles
         SET ${updates.join(', ')}
         WHERE id = ${circleIdParam} AND status = 'ACTIVE'
         RETURNING id, name, recipient_name, status, created_at, updated_at`,
        values
      );

      if (updateRes.rows.length === 0) {
        // Zero rows updated even though row existed => was closed concurrently
        const err = new Error('This operation cannot be performed on a closed care circle');
        (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
        throw err;
      }

      updatedCircleRow = updateRes.rows[0];

      // Audit log the update transactionally (details minimized to changedFields only per PRD privacy requirements)
      const actorLabel = actorEmail || 'Owner';
      await client.query(
        `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
         VALUES ($1, $2, $3, 'CIRCLE_UPDATED', 'circle', $4, $5)`,
        [
          circleId,
          actorId,
          actorLabel,
          circleId,
          JSON.stringify({
            changedFields,
          }),
        ]
      );
    }

    await client.query('COMMIT');

    return {
      id: updatedCircleRow.id,
      name: updatedCircleRow.name,
      recipientName: updatedCircleRow.recipient_name,
      status: updatedCircleRow.status as CircleStatus,
      createdAt: updatedCircleRow.created_at.toISOString ? updatedCircleRow.created_at.toISOString() : String(updatedCircleRow.created_at),
      updatedAt: updatedCircleRow.updated_at.toISOString ? updatedCircleRow.updated_at.toISOString() : String(updatedCircleRow.updated_at),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
