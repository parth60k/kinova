// ============================================================================
// Kinova Shared Types
// Shared between frontend and backend — no server-only imports here.
// ============================================================================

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

/** Authenticated user info returned by GET /api/me */
export interface MeResponse {
  id: string;
  email: string | null;
  createdAt: string;
  appUser: AppUser | null;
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

/** Circle roles as defined in the PRD */
export const CIRCLE_ROLES = ['OWNER', 'FAMILY_MEMBER', 'HELPER', 'RECIPIENT'] as const;
export type CircleRole = typeof CIRCLE_ROLES[number];
