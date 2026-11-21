import { pool } from '../db/client.js';
import {
  type InvitableRole,
  type CircleMember,
  type CircleMemberSummary,
  type CircleRole,
  type MemberIdentityType,
  type CircleMemberStatus,
} from '@kinova/shared';

export interface UpdateRoleResult {
  id: string;
  role: CircleRole;
  updatedAt: string;
}

export interface RemoveMemberResult {
  id: string;
  status: CircleMemberStatus;
  updatedAt: string;
}

/**
 * Updates a circle member's role.
 * - OWNER only (verified via requireCirclePermission('change_member_role')).
 * - Cannot change role of an active OWNER (ownership transfer required).
 * - Cannot set role to OWNER (must be an InvitableRole: FAMILY_MEMBER, HELPER, RECIPIENT).
 * - Cannot change role on CLOSED circle.
 * - Records transactional MEMBER_ROLE_CHANGED audit log with minimized data.
 */
export async function updateMemberRole(
  circleId: string,
  memberId: string,
  actorId: string,
  actorEmail: string | null,
  newRole: InvitableRole
): Promise<UpdateRoleResult> {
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

    // 2. Lock target member FOR UPDATE
    const memberRes = await client.query(
      `SELECT id, circle_id, user_id, role, identity_type, status
       FROM circle_members
       WHERE id = $1 AND circle_id = $2
       FOR UPDATE`,
      [memberId, circleId]
    );

    if (memberRes.rows.length === 0) {
      const err = new Error('Circle member not found');
      (err as unknown as { code: string }).code = 'MEMBER_NOT_FOUND';
      throw err;
    }

    const target = memberRes.rows[0];
    if (target.status !== 'ACTIVE') {
      const err = new Error('Cannot update role of an inactive or removed member');
      (err as unknown as { code: string }).code = 'MEMBER_INACTIVE';
      throw err;
    }

    if (target.role === 'OWNER') {
      const err = new Error('Cannot change the role of the circle Owner. Use ownership transfer.');
      (err as unknown as { code: string }).code = 'CANNOT_CHANGE_OWNER_ROLE';
      throw err;
    }

    if (target.identity_type === 'WHATSAPP_ONLY') {
      const err = new Error('Cannot change the role of a WhatsApp-only member');
      (err as unknown as { code: string }).code = 'WHATSAPP_ONLY_ROLE_IMMUTABLE';
      throw err;
    }

    const oldRole = target.role;

    // 3. Update role
    const updateRes = await client.query(
      `UPDATE circle_members
       SET role = $1, updated_at = NOW()
       WHERE id = $2 AND circle_id = $3 AND status = 'ACTIVE'
       RETURNING id, role, updated_at`,
      [newRole, memberId, circleId]
    );

    if (updateRes.rows.length === 0) {
      const err = new Error('Member update failed: member state changed');
      (err as unknown as { code: string }).code = 'MEMBER_STATE_CONFLICT';
      throw err;
    }

    const updatedRow = updateRes.rows[0];

    // 3b. If target member was proposed owner in a pending transfer offer and role is changed away from FAMILY_MEMBER, cancel the offer
    if (target.user_id && newRole !== 'FAMILY_MEMBER') {
      const pendingOffer = await client.query(
        `SELECT id FROM ownership_transfer_offers
         WHERE circle_id = $1 AND proposed_owner_id = $2 AND status = 'PENDING'
         FOR UPDATE`,
        [circleId, target.user_id]
      );
      if (pendingOffer.rows.length > 0) {
        const offerId = pendingOffer.rows[0].id;
        await client.query(
          `UPDATE ownership_transfer_offers
           SET status = 'CANCELLED', updated_at = NOW()
           WHERE id = $1`,
          [offerId]
        );
        const actorLabel = actorEmail || 'Owner';
        await client.query(
          `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
           VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_CANCELLED', 'ownership_transfer', $4, $5)`,
          [circleId, actorId, actorLabel, offerId, JSON.stringify({ changedFields: ['status'], reason: 'Proposed owner role changed to non-family member' })]
        );
      }
    }

    // 4. Transactional audit log
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEMBER_ROLE_CHANGED', 'member', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        memberId,
        JSON.stringify({
          changedFields: ['role'],
          oldRole,
          newRole,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: updatedRow.id,
      role: updatedRow.role as CircleRole,
      updatedAt: updatedRow.updated_at.toISOString ? updatedRow.updated_at.toISOString() : String(updatedRow.updated_at),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Removes a member from a care circle.
 * - Sets status = 'REMOVED' (soft removal preserving audit records).
 * - Immediate access revocation: requireCircleMember excludes REMOVED members.
 * - OWNER cannot be removed (trigger prevent_active_owner_removal + service check).
 * - Cannot remove on CLOSED circle.
 * - Records transactional MEMBER_REMOVED audit log.
 */
export async function removeMember(
  circleId: string,
  memberId: string,
  actorId: string,
  actorEmail: string | null
): Promise<RemoveMemberResult> {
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

    // 2. Lock target member FOR UPDATE
    const memberRes = await client.query(
      `SELECT id, circle_id, user_id, role, status
       FROM circle_members
       WHERE id = $1 AND circle_id = $2
       FOR UPDATE`,
      [memberId, circleId]
    );

    if (memberRes.rows.length === 0) {
      const err = new Error('Circle member not found');
      (err as unknown as { code: string }).code = 'MEMBER_NOT_FOUND';
      throw err;
    }

    const target = memberRes.rows[0];
    if (target.status === 'REMOVED') {
      const err = new Error('Member is already removed from this care circle');
      (err as unknown as { code: string }).code = 'MEMBER_ALREADY_REMOVED';
      throw err;
    }

    if (target.role === 'OWNER') {
      const err = new Error('Cannot remove the active Owner. Transfer ownership or close the circle first.');
      (err as unknown as { code: string }).code = 'CANNOT_REMOVE_OWNER';
      throw err;
    }

    if (target.user_id && target.user_id === actorId) {
      const err = new Error('Owner cannot remove themselves from their own care circle.');
      (err as unknown as { code: string }).code = 'CANNOT_REMOVE_SELF';
      throw err;
    }

    // 3. If target member was proposed owner in a pending transfer offer, cancel that offer
    if (target.user_id) {
      const pendingOffer = await client.query(
        `SELECT id FROM ownership_transfer_offers
         WHERE circle_id = $1 AND proposed_owner_id = $2 AND status = 'PENDING'
         FOR UPDATE`,
        [circleId, target.user_id]
      );
      if (pendingOffer.rows.length > 0) {
        const offerId = pendingOffer.rows[0].id;
        await client.query(
          `UPDATE ownership_transfer_offers
           SET status = 'CANCELLED', updated_at = NOW()
           WHERE id = $1`,
          [offerId]
        );
        const actorLabel = actorEmail || 'Owner';
        await client.query(
          `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
           VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_CANCELLED', 'ownership_transfer', $4, $5)`,
          [circleId, actorId, actorLabel, offerId, JSON.stringify({ changedFields: ['status'], reason: 'Proposed owner was removed' })]
        );
      }

      // Revoke any pending invitations addressed to this user's email in this circle
      const userRes = await client.query('SELECT email FROM users WHERE id = $1', [target.user_id]);
      if (userRes.rows.length > 0 && userRes.rows[0].email) {
        const email = userRes.rows[0].email.toLowerCase();
        await client.query(
          `UPDATE circle_invitations
           SET status = 'REVOKED'
           WHERE circle_id = $1 AND lower(email) = $2 AND status = 'PENDING'`,
          [circleId, email]
        );
      }
    }

    // 4. Update status = 'REMOVED'
    const updateRes = await client.query(
      `UPDATE circle_members
       SET status = 'REMOVED', updated_at = NOW()
       WHERE id = $1 AND circle_id = $2
       RETURNING id, status, updated_at`,
      [memberId, circleId]
    );

    const updatedRow = updateRes.rows[0];

    // 5. Transactional audit log
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEMBER_REMOVED', 'member', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        memberId,
        JSON.stringify({
          changedFields: ['status'],
          removedRole: target.role,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: updatedRow.id,
      status: updatedRow.status as CircleMemberStatus,
      updatedAt: updatedRow.updated_at.toISOString ? updatedRow.updated_at.toISOString() : String(updatedRow.updated_at),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
