import { pool } from '../db/client.js';
import {
  type OwnershipTransferOffer,
  type OwnershipTransferStatus,
  type IncomingOwnershipTransfer,
} from '@kinova/shared';

export interface AcceptTransferResult {
  success: true;
  newRole: 'OWNER';
}

/**
 * Persists an EXPIRED status update and audit log in a dedicated committed transaction.
 * Ensures the expiration state is not rolled back when an accept or reject attempt errors out.
 */
export async function markTransferOfferExpired(
  circleId: string,
  offerId: string,
  actorId: string | null,
  actorLabel: string
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updateRes = await client.query(
      `UPDATE ownership_transfer_offers
       SET status = 'EXPIRED', updated_at = NOW()
       WHERE id = $1 AND status = 'PENDING'`,
      [offerId]
    );
    if (updateRes.rowCount && updateRes.rowCount > 0) {
      await client.query(
        `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
         VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_EXPIRED', 'ownership_transfer', $4, $5)`,
        [circleId, actorId, actorLabel, offerId, JSON.stringify({ reason: 'Offer expired past 72-hour window' })]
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
 * Initiates an ownership transfer offer.
 * - OWNER only (verified via requireCirclePermission('initiate_ownership_transfer')).
 * - Circle must be ACTIVE (requireActiveCircle).
 * - Target must be an active STANDARD FAMILY_MEMBER in the same circle.
 * - Current Owner cannot transfer ownership to themselves.
 * - Exactly one pending offer per circle (PRD §5.1).
 * - Offer expires in 72 hours.
 * - Lock hierarchy: Circle (1) -> Offer (2) -> Member (3) -> Audit -> Commit.
 */
export async function initiateOwnershipTransfer(
  circleId: string,
  currentOwnerId: string,
  currentOwnerEmail: string | null,
  proposedOwnerId: string
): Promise<OwnershipTransferOffer> {
  if (currentOwnerId === proposedOwnerId) {
    const err = new Error('Cannot initiate ownership transfer to yourself');
    (err as unknown as { code: string }).code = 'CANNOT_TRANSFER_TO_SELF';
    throw err;
  }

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

    // 2. Lock & check existing pending transfer offer in this circle
    const existingOfferRes = await client.query(
      `SELECT id, expires_at
       FROM ownership_transfer_offers
       WHERE circle_id = $1 AND status = 'PENDING'
       FOR UPDATE`,
      [circleId]
    );

    if (existingOfferRes.rows.length > 0) {
      const existing = existingOfferRes.rows[0];
      const isExpired = new Date(existing.expires_at).getTime() <= Date.now();
      if (isExpired) {
        // Expire the stale offer within this transaction
        await client.query(
          `UPDATE ownership_transfer_offers SET status = 'EXPIRED', updated_at = NOW() WHERE id = $1`,
          [existing.id]
        );
        const actorLabel = currentOwnerEmail || 'Owner';
        await client.query(
          `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
           VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_EXPIRED', 'ownership_transfer', $4, $5)`,
          [circleId, currentOwnerId, actorLabel, existing.id, JSON.stringify({ reason: 'Superseded by new transfer offer' })]
        );
      } else {
        const err = new Error('An ownership transfer offer is already pending for this care circle');
        (err as unknown as { code: string }).code = 'TRANSFER_ALREADY_PENDING';
        throw err;
      }
    }

    // 3. Lock and validate proposed owner's membership
    const proposedMemberRes = await client.query(
      `SELECT id, role, status, identity_type
       FROM circle_members
       WHERE circle_id = $1 AND user_id = $2
       FOR UPDATE`,
      [circleId, proposedOwnerId]
    );

    if (proposedMemberRes.rows.length === 0 || proposedMemberRes.rows[0].status !== 'ACTIVE') {
      const err = new Error('Proposed owner must be an active member of this care circle');
      (err as unknown as { code: string }).code = 'PROPOSED_OWNER_NOT_ACTIVE_MEMBER';
      throw err;
    }

    const proposed = proposedMemberRes.rows[0];
    if (proposed.identity_type === 'WHATSAPP_ONLY') {
      const err = new Error('WhatsApp-only members cannot become circle Owners');
      (err as unknown as { code: string }).code = 'WHATSAPP_ONLY_CANNOT_BE_OWNER';
      throw err;
    }

    if (proposed.role !== 'FAMILY_MEMBER') {
      const err = new Error('Proposed owner must hold the FAMILY_MEMBER role');
      (err as unknown as { code: string }).code = 'PROPOSED_OWNER_MUST_BE_FAMILY_MEMBER';
      throw err;
    }

    // 4. Insert offer with 72-hour expiry (PRD §5.1)
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    const insertRes = await client.query(
      `INSERT INTO ownership_transfer_offers (circle_id, current_owner_id, proposed_owner_id, status, expires_at)
       VALUES ($1, $2, $3, 'PENDING', $4)
       RETURNING id, circle_id, current_owner_id, proposed_owner_id, status, expires_at, created_at`,
      [circleId, currentOwnerId, proposedOwnerId, expiresAt.toISOString()]
    );

    const offer = insertRes.rows[0];

    // Fetch proposed owner profile for response display
    const userRes = await client.query(
      'SELECT email, display_name FROM users WHERE id = $1',
      [proposedOwnerId]
    );
    const proposedUser = userRes.rows[0];

    // 5. Transactional audit log
    const actorLabel = currentOwnerEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_REQUESTED', 'ownership_transfer', $4, $5)`,
      [
        circleId,
        currentOwnerId,
        actorLabel,
        offer.id,
        JSON.stringify({
          changedFields: ['pending_transfer_offer'],
          proposedOwnerId,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: offer.id,
      circleId: offer.circle_id,
      currentOwnerId: offer.current_owner_id,
      proposedOwnerId: offer.proposed_owner_id,
      status: offer.status as OwnershipTransferStatus,
      expiresAt: offer.expires_at.toISOString ? offer.expires_at.toISOString() : String(offer.expires_at),
      createdAt: offer.created_at.toISOString ? offer.created_at.toISOString() : String(offer.created_at),
      proposedOwner: proposedUser ? {
        email: proposedUser.email,
        displayName: proposedUser.display_name,
      } : undefined,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Accepts an ownership transfer offer.
 * - Re-authentication required (PRD §5.1).
 * - Proposed owner only (verified via requireCirclePermission('accept_ownership_transfer') and offer check).
 * - Lock hierarchy:
 *   1. Lock circle FOR UPDATE (must be ACTIVE).
 *   2. Lock offer FOR UPDATE (must be PENDING, not expired).
 *   3. Lock members deterministically sorted by user_id FOR UPDATE.
 *   4. Demote old Owner to FAMILY_MEMBER (rowCount === 1 check).
 *   5. Promote proposed Owner to OWNER (rowCount === 1 check).
 *   6. Mark offer ACCEPTED (rowCount === 1 check).
 *   7. Record audit events.
 *   8. Commit (deferred trigger validates exactly 1 active Owner).
 */
export async function acceptOwnershipTransfer(
  circleId: string,
  transferId: string,
  callerUserId: string,
  callerEmail: string | null,
  isReauthenticated: boolean
): Promise<AcceptTransferResult> {
  if (!isReauthenticated) {
    const err = new Error('Re-authentication required to accept ownership transfer');
    (err as unknown as { code: string }).code = 'REAUTH_REQUIRED';
    throw err;
  }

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
      const err = new Error('Cannot accept ownership transfer in a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    // 2. Lock transfer offer FOR UPDATE
    const offerRes = await client.query(
      `SELECT id, circle_id, current_owner_id, proposed_owner_id, status, expires_at
       FROM ownership_transfer_offers
       WHERE id = $1 AND circle_id = $2
       FOR UPDATE`,
      [transferId, circleId]
    );

    if (offerRes.rows.length === 0) {
      const err = new Error('Ownership transfer offer not found');
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_NOT_FOUND';
      throw err;
    }

    const offer = offerRes.rows[0];

    // Check expiration - separate dedicated committed transaction so expiration persists
    if (new Date(offer.expires_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK');
      const actorLabel = callerEmail || 'Family Member';
      await markTransferOfferExpired(circleId, offer.id, callerUserId, actorLabel);

      const err = new Error('This ownership transfer offer has expired');
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_EXPIRED';
      throw err;
    }

    if (offer.status !== 'PENDING') {
      const err = new Error(`Cannot accept offer with status '${offer.status}'`);
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_NOT_PENDING';
      throw err;
    }

    // Verify caller is the designated proposed owner
    if (offer.proposed_owner_id !== callerUserId) {
      const err = new Error('Only the designated proposed Owner can accept this transfer offer');
      (err as unknown as { code: string }).code = 'FORBIDDEN';
      throw err;
    }

    // 3. Lock both members deterministically sorted by user_id FOR UPDATE
    const membersRes = await client.query(
      `SELECT id, user_id, role, status, identity_type
       FROM circle_members
       WHERE circle_id = $1 AND user_id IN ($2, $3)
       ORDER BY user_id ASC
       FOR UPDATE`,
      [circleId, offer.current_owner_id, offer.proposed_owner_id]
    );

    const oldOwner = membersRes.rows.find((m: { user_id: string }) => m.user_id === offer.current_owner_id);
    const newOwner = membersRes.rows.find((m: { user_id: string }) => m.user_id === offer.proposed_owner_id);

    if (!oldOwner || oldOwner.status !== 'ACTIVE' || oldOwner.role !== 'OWNER') {
      const err = new Error('Current Owner is no longer an active Owner of this circle');
      (err as unknown as { code: string }).code = 'INVALID_CURRENT_OWNER_STATE';
      throw err;
    }

    if (
      !newOwner ||
      newOwner.status !== 'ACTIVE' ||
      newOwner.role !== 'FAMILY_MEMBER' ||
      newOwner.identity_type !== 'STANDARD'
    ) {
      const err = new Error('Proposed owner is no longer an active standard Family Member');
      (err as unknown as { code: string }).code = 'INVALID_PROPOSED_OWNER_STATE';
      throw err;
    }

    // 4. Sequential atomic role transfer with defensive row count assertions
    // Step A: Demote old Owner to FAMILY_MEMBER
    const demoteRes = await client.query(
      `UPDATE circle_members
       SET role = 'FAMILY_MEMBER', updated_at = NOW()
       WHERE circle_id = $1 AND user_id = $2 AND role = 'OWNER'`,
      [circleId, offer.current_owner_id]
    );
    if (demoteRes.rowCount !== 1) {
      throw new Error('Failed to demote current owner: state changed');
    }

    // Step B: Promote proposed Owner to OWNER
    const promoteRes = await client.query(
      `UPDATE circle_members
       SET role = 'OWNER', updated_at = NOW()
       WHERE circle_id = $1 AND user_id = $2 AND role = 'FAMILY_MEMBER'`,
      [circleId, offer.proposed_owner_id]
    );
    if (promoteRes.rowCount !== 1) {
      throw new Error('Failed to promote proposed owner: state changed');
    }

    // Step C: Mark offer ACCEPTED
    const offerUpdateRes = await client.query(
      `UPDATE ownership_transfer_offers
       SET status = 'ACCEPTED', updated_at = NOW()
       WHERE id = $1 AND status = 'PENDING'`,
      [offer.id]
    );
    if (offerUpdateRes.rowCount !== 1) {
      throw new Error('Failed to accept transfer offer: state changed');
    }

    // 5. Record audit entries
    const actorLabel = callerEmail || 'New Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_ACCEPTED', 'ownership_transfer', $4, $5)`,
      [
        circleId,
        callerUserId,
        actorLabel,
        offer.id,
        JSON.stringify({
          changedFields: ['status', 'owner'],
          previousOwnerId: offer.current_owner_id,
          newOwnerId: offer.proposed_owner_id,
        }),
      ]
    );

    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEMBER_ROLE_CHANGED', 'member', $4, $5)`,
      [
        circleId,
        callerUserId,
        actorLabel,
        oldOwner.id,
        JSON.stringify({
          changedFields: ['role'],
          oldRole: 'OWNER',
          newRole: 'FAMILY_MEMBER',
          reason: 'Ownership transfer demotion',
        }),
      ]
    );

    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEMBER_ROLE_CHANGED', 'member', $4, $5)`,
      [
        circleId,
        callerUserId,
        actorLabel,
        newOwner.id,
        JSON.stringify({
          changedFields: ['role'],
          oldRole: 'FAMILY_MEMBER',
          newRole: 'OWNER',
          reason: 'Ownership transfer promotion',
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      success: true,
      newRole: 'OWNER',
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Rejects an ownership transfer offer.
 * - Designated proposed owner only.
 * - Lock hierarchy: Circle (1) -> Offer (2).
 * - Status transitions to REJECTED.
 * - Transactionally records OWNERSHIP_TRANSFER_REJECTED audit log.
 */
export async function rejectOwnershipTransfer(
  circleId: string,
  transferId: string,
  callerUserId: string,
  callerEmail: string | null
): Promise<{ success: boolean; message: string }> {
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

    // 2. Lock offer FOR UPDATE
    const offerRes = await client.query(
      `SELECT id, circle_id, current_owner_id, proposed_owner_id, status, expires_at
       FROM ownership_transfer_offers
       WHERE id = $1 AND circle_id = $2
       FOR UPDATE`,
      [transferId, circleId]
    );

    if (offerRes.rows.length === 0) {
      const err = new Error('Ownership transfer offer not found');
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_NOT_FOUND';
      throw err;
    }

    const offer = offerRes.rows[0];

    if (new Date(offer.expires_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK');
      const actorLabel = callerEmail || 'Family Member';
      await markTransferOfferExpired(circleId, offer.id, callerUserId, actorLabel);

      const err = new Error('This ownership transfer offer has expired');
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_EXPIRED';
      throw err;
    }

    if (offer.status !== 'PENDING') {
      const err = new Error(`Cannot reject offer with status '${offer.status}'`);
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_NOT_PENDING';
      throw err;
    }

    if (offer.proposed_owner_id !== callerUserId) {
      const err = new Error('Only the designated proposed Owner can decline this transfer offer');
      (err as unknown as { code: string }).code = 'FORBIDDEN';
      throw err;
    }

    // 3. Mark REJECTED
    const updateRes = await client.query(
      `UPDATE ownership_transfer_offers
       SET status = 'REJECTED', updated_at = NOW()
       WHERE id = $1 AND status = 'PENDING'`,
      [offer.id]
    );
    if (updateRes.rowCount !== 1) {
      throw new Error('Failed to reject transfer offer: state changed');
    }

    // 4. Audit log
    const actorLabel = callerEmail || 'Family Member';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_REJECTED', 'ownership_transfer', $4, $5)`,
      [
        circleId,
        callerUserId,
        actorLabel,
        offer.id,
        JSON.stringify({
          changedFields: ['status'],
        }),
      ]
    );

    await client.query('COMMIT');

    return { success: true, message: 'Ownership transfer offer declined' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Cancels a pending ownership transfer offer.
 * - Current Owner only.
 * - Lock hierarchy: Circle (1) -> Offer (2).
 * - Status transitions to CANCELLED.
 * - Transactionally records OWNERSHIP_TRANSFER_CANCELLED audit log.
 */
export async function cancelOwnershipTransfer(
  circleId: string,
  transferId: string,
  callerUserId: string,
  callerEmail: string | null
): Promise<{ success: boolean; message: string }> {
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

    // 2. Lock offer FOR UPDATE
    const offerRes = await client.query(
      `SELECT id, circle_id, current_owner_id, proposed_owner_id, status, expires_at
       FROM ownership_transfer_offers
       WHERE id = $1 AND circle_id = $2
       FOR UPDATE`,
      [transferId, circleId]
    );

    if (offerRes.rows.length === 0) {
      const err = new Error('Ownership transfer offer not found');
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_NOT_FOUND';
      throw err;
    }

    const offer = offerRes.rows[0];

    if (offer.status !== 'PENDING') {
      const err = new Error(`Cannot cancel offer with status '${offer.status}'`);
      (err as unknown as { code: string }).code = 'TRANSFER_OFFER_NOT_PENDING';
      throw err;
    }

    if (offer.current_owner_id !== callerUserId) {
      const err = new Error('Only the current Owner can cancel this transfer offer');
      (err as unknown as { code: string }).code = 'FORBIDDEN';
      throw err;
    }

    // 3. Mark CANCELLED
    const updateRes = await client.query(
      `UPDATE ownership_transfer_offers
       SET status = 'CANCELLED', updated_at = NOW()
       WHERE id = $1 AND status = 'PENDING'`,
      [offer.id]
    );
    if (updateRes.rowCount !== 1) {
      throw new Error('Failed to cancel transfer offer: state changed');
    }

    // 4. Audit log
    const actorLabel = callerEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'OWNERSHIP_TRANSFER_CANCELLED', 'ownership_transfer', $4, $5)`,
      [
        circleId,
        callerUserId,
        actorLabel,
        offer.id,
        JSON.stringify({
          changedFields: ['status'],
        }),
      ]
    );

    await client.query('COMMIT');

    return { success: true, message: 'Ownership transfer offer cancelled' };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Retrieves pending incoming ownership transfer offers addressed to the user.
 * - Only pending, unexpired offers are returned.
 * - Circle must be in ACTIVE status.
 * - Caller must be the designated proposed_owner_id.
 */
export async function getIncomingOwnershipTransfers(
  userId: string
): Promise<IncomingOwnershipTransfer[]> {
  const res = await pool.query(
    `SELECT t.id, t.circle_id, t.current_owner_id, t.proposed_owner_id, t.status, t.expires_at, t.created_at,
            c.name AS circle_name, c.recipient_name,
            u.display_name AS current_owner_name, u.email AS current_owner_email
     FROM ownership_transfer_offers t
     JOIN circles c ON c.id = t.circle_id
     JOIN users u ON u.id = t.current_owner_id
     WHERE t.proposed_owner_id = $1
       AND t.status = 'PENDING'
       AND t.expires_at > NOW()
       AND c.status = 'ACTIVE'
     ORDER BY t.created_at DESC`,
    [userId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    circleId: r.circle_id,
    circleName: r.circle_name,
    recipientName: r.recipient_name,
    currentOwnerId: r.current_owner_id,
    currentOwnerName: r.current_owner_name || r.current_owner_email || 'Circle Owner',
    proposedOwnerId: r.proposed_owner_id,
    status: r.status as OwnershipTransferStatus,
    expiresAt: r.expires_at.toISOString ? r.expires_at.toISOString() : String(r.expires_at),
    createdAt: r.created_at.toISOString ? r.created_at.toISOString() : String(r.created_at),
  }));
}

