// ============================================================================
// Kinova Shared Types
// Preserves Phase 1 types and defines Phase 2 Circle & Role domain types.
// Zero server-only dependencies.
// ============================================================================

// ----------------------------------------------------------------------------
// Phase 1 Envelopes & User Types (Preserved)
// ----------------------------------------------------------------------------

/** Standard API envelope for successful responses */
export interface ApiResponse<T = unknown> {
  success: true;
  data: T;
}

/** Standard API envelope for error responses */
export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/** Health check response */
export interface HealthResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  version: string;
  services: {
    database: 'connected' | 'error';
    auth: 'configured' | 'error';
  };
}

/** Application user record (maps Supabase auth → app user) */
export interface AppUser {
  id: string;
  authId: string;
  email: string | null;
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Authenticated user info returned by GET /api/me */
export interface MeResponse {
  id: string;
  email: string | null;
  createdAt: string;
  appUser: AppUser | null;
}

// ----------------------------------------------------------------------------
// Phase 2 Roles & Invariants
// ----------------------------------------------------------------------------

/**
 * All supported circle roles as defined in PRD §5.
 * Note: WHATSAPP_ONLY is NOT a circle role; it is an identity type.
 */
export const CIRCLE_ROLES = ['OWNER', 'FAMILY_MEMBER', 'HELPER', 'RECIPIENT'] as const;
export type CircleRole = (typeof CIRCLE_ROLES)[number];

/**
 * Roles that an Owner can invite someone into.
 * Owner cannot directly invite another Owner (ownership transfer required).
 */
export const INVITABLE_ROLES = ['FAMILY_MEMBER', 'HELPER', 'RECIPIENT'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

/**
 * Participant identity type (PRD §5).
 * WHATSAPP_ONLY is a restricted participant identity type (P1), NOT a circle role.
 * WHATSAPP_ONLY participants have no web session and can only confirm assigned items via action tokens.
 */
export const MEMBER_IDENTITY_TYPES = ['STANDARD', 'WHATSAPP_ONLY'] as const;
export type MemberIdentityType = (typeof MEMBER_IDENTITY_TYPES)[number];

export type CircleStatus = 'ACTIVE' | 'CLOSED';
export type CircleMemberStatus = 'ACTIVE' | 'REMOVED';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'REJECTED';
export type OwnershipTransferStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED';

// ----------------------------------------------------------------------------
// Phase 2 Domain Entities
// ----------------------------------------------------------------------------

export interface Circle {
  id: string;
  name: string;
  recipientName: string;
  status: CircleStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Redacted member summary suitable for non-owner participants.
 * Does not expose email addresses or private account identifiers (PRD §5, §8).
 */
export interface CircleMemberSummary {
  id: string;
  role: CircleRole;
  identityType: MemberIdentityType;
  displayName: string | null;
  joinedAt: string;
}

/**
 * Full circle member record.
 * API-side filtering required: Only OWNER receives full records with emails.
 */
export interface CircleMember extends CircleMemberSummary {
  circleId: string;
  userId: string;
  status: CircleMemberStatus;
  updatedAt: string;
  user?: {
    email: string | null;
    displayName: string | null;
  };
}

/**
 * Circle invitation record.
 * Token is stored as SHA-256 hash in the database.
 * Only the OWNER may list pending invitations.
 */
export interface CircleInvitation {
  id: string;
  circleId: string;
  email: string;
  role: InvitableRole;
  status: InvitationStatus;
  invitedBy: string;
  expiresAt: string;
  createdAt: string;
}

/**
 * Ownership transfer offer record (PRD §5.1).
 * Exactly one pending offer may exist per circle at any time.
 * Default offer expiry is 72 hours.
 */
export interface OwnershipTransferOffer {
  id: string;
  circleId: string;
  currentOwnerId: string;
  proposedOwnerId: string;
  status: OwnershipTransferStatus;
  expiresAt: string;
  createdAt: string;
  proposedOwner?: {
    email: string | null;
    displayName: string | null;
  };
}

export const AUDIT_ACTIONS = [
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
  'OWNERSHIP_TRANSFER_EXPIRED',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export type AuditResourceType = 'circle' | 'member' | 'invitation' | 'ownership_transfer';

/**
 * Audit log entry.
 * API-side filtering required (PRD §7.7, §8):
 * - OWNER: Accesses circle-wide administrative events (excluding recipient-private records).
 * - FAMILY_MEMBER: Accesses ONLY audit entries where actorId matches their own userId.
 * - RECIPIENT: Accesses log of grants and accesses to recipient-private records.
 * - HELPER: No access to audit logs.
 */
export interface AuditLogEntry {
  id: string;
  circleId: string;
  actorId: string | null;
  action: AuditAction;
  resourceType: AuditResourceType;
  resourceId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
  actor?: {
    email: string | null;
    displayName: string | null;
  } | null;
}

// ----------------------------------------------------------------------------
// Phase 2 API Payloads & Responses
// ----------------------------------------------------------------------------

/**
 * Fine-grained display capabilities returned to the frontend.
 * Evaluated server-side via can() to toggle UI controls.
 */
export interface CircleCapabilities {
  canManageMembers: boolean;
  canInviteMembers: boolean;
  canRemoveMembers: boolean;
  canChangeRoles: boolean;
  canInitiateTransfer: boolean;
  canAcceptTransfer: boolean;
  canRejectTransfer: boolean;
  canCancelTransfer: boolean;
  canViewCircleSettings: boolean;
  canViewFullMemberDirectory: boolean;
  canViewBasicMemberRoster: boolean;
  canViewCircleAudit: boolean;
  canViewOwnAudit: boolean;
  canViewRecipientAudit: boolean;
  canEditCircle: boolean;
}

export interface CircleListItem {
  id: string;
  name: string;
  recipientName: string;
  status: CircleStatus;
  myRole: CircleRole;
  memberCount: number;
  joinedAt: string;
}

/**
 * Circle details response.
 * API-side filtering required (PRD §5, §8):
 * - members: OWNER receives full records; FAMILY_MEMBER and RECIPIENT receive summaries; HELPER receives empty/assigned-only list.
 * - pendingInvitations: Included ONLY for OWNER.
 * - pendingTransfer: Included ONLY for current Owner and designated target Family Member.
 */
export interface CircleDetailsResponse {
  circle: Circle;
  myRole: CircleRole;
  capabilities: CircleCapabilities;
  members: CircleMemberSummary[];
  pendingInvitations?: CircleInvitation[];
  pendingTransfer?: OwnershipTransferOffer | null;
}

export interface InvitationDetailsResponse {
  circleName: string;
  role: InvitableRole;
  expiresAt: string;
  id?: string;
  recipientName?: string;
  invitedEmail?: string;
  isExpired?: boolean;
}
