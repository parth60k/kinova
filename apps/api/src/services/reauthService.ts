import crypto from 'node:crypto';
import { pool } from '../db/client.js';
import { config } from '../config.js';

interface ReauthPayload {
  sub: string; // User ID
  purpose: string;
  jti: string; // Unique nonce
  iat: number;
  exp: number;
}

export interface VerifyReauthResult {
  valid: boolean;
  code?:
    | 'MISSING_REAUTH_PROOF'
    | 'INVALID_REAUTH_PROOF'
    | 'EXPIRED_REAUTH_PROOF'
    | 'REAUTH_USER_MISMATCH'
    | 'REAUTH_PURPOSE_MISMATCH'
    | 'REAUTH_PROOF_ALREADY_USED'
    | 'REAUTH_SECRET_MISCONFIGURED'
    | 'REAUTH_DATABASE_ERROR';
  message?: string;
}

/** Maximum allowed re-authentication token lifetime (10 minutes) */
const MAX_REAUTH_LIFETIME_MS = 10 * 60 * 1000;

/** Allowable clock skew for issued-at time validation (60 seconds) */
const MAX_CLOCK_SKEW_MS = 60 * 1000;

/**
 * Retrieves and validates the server HMAC signing secret.
 * Enforces fail-closed behavior: fails immediately if missing or weaker than 32 characters.
 * Never logs or exposes secret material.
 */
export function getSigningKey(): string {
  const secret = process.env.REAUTH_HMAC_SECRET || config.reauthHmacSecret;
  if (!secret || typeof secret !== 'string' || secret.trim().length < 32) {
    throw new Error(
      'REAUTH_HMAC_SECRET is missing or insecure. A minimum 32-character high-entropy secret must be configured.'
    );
  }
  return secret.trim();
}

/**
 * Creates a cryptographically signed, short-lived re-authentication proof token.
 * Bound to the user ID and a specific purpose.
 * Default validity: 5 minutes.
 */
export function createReauthProof(
  userId: string,
  purpose: string = 'ownership_transfer',
  expiresInMs: number = 5 * 60 * 1000
): string {
  const secret = getSigningKey();
  const now = Date.now();
  const payload: ReauthPayload = {
    sub: userId,
    purpose,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + expiresInMs,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');

  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies and atomically consumes a re-authentication proof token.
 * - Enforces HMAC-SHA256 signature verification in constant time before trusting payload.
 * - Validates token structure, issued-at time, expiration time, maximum lifetime, user binding, and purpose.
 * - Atomically consumes the unique nonce (jti) in PostgreSQL (consumed_reauth_tokens table).
 * - Multi-instance safe, process restart safe, deployment safe.
 * - Database failures fail closed.
 * - Invalid proofs never consume state or touch the database table.
 */
export async function verifyAndConsumeReauthProof(
  proof: string | undefined | null,
  expectedUserId: string,
  expectedPurpose: string = 'ownership_transfer'
): Promise<VerifyReauthResult> {
  if (!proof || typeof proof !== 'string' || proof.trim().length === 0) {
    return {
      valid: false,
      code: 'MISSING_REAUTH_PROOF',
      message: 'Re-authentication proof token is required',
    };
  }

  const parts = proof.trim().split('.');
  if (parts.length !== 2) {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Malformed re-authentication proof format',
    };
  }

  const [encodedPayload, receivedSignature] = parts;

  let secret: string;
  try {
    secret = getSigningKey();
  } catch (err: any) {
    return {
      valid: false,
      code: 'REAUTH_SECRET_MISCONFIGURED',
      message: err.message || 'Server re-authentication secret is misconfigured',
    };
  }

  const expectedSignature = crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');

  // Constant-time signature verification
  const receivedBuf = Buffer.from(receivedSignature);
  const expectedBuf = Buffer.from(expectedSignature);
  if (receivedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(receivedBuf, expectedBuf)) {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Re-authentication proof signature is invalid',
    };
  }

  let payload: ReauthPayload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Failed to decode re-authentication payload',
    };
  }

  // Strictly validate required payload fields and types
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.sub !== 'string' ||
    !payload.sub.trim() ||
    typeof payload.purpose !== 'string' ||
    !payload.purpose.trim() ||
    typeof payload.jti !== 'string' ||
    !payload.jti.trim() ||
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp)
  ) {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Re-authentication proof payload has invalid structure or missing required claims',
    };
  }

  const now = Date.now();

  // Expiration check against current time
  if (payload.exp <= now) {
    return {
      valid: false,
      code: 'EXPIRED_REAUTH_PROOF',
      message: 'Re-authentication proof has expired. Please re-authenticate.',
    };
  }

  // Validate issued-at time (reject if clock is skewed into future beyond tolerance)
  if (payload.iat > now + MAX_CLOCK_SKEW_MS) {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Re-authentication proof issued-at timestamp is in the future',
    };
  }

  // Validate token lifetime bounds (exp must be strictly after iat)
  if (payload.exp <= payload.iat) {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Re-authentication proof expiration must be strictly after issued-at time',
    };
  }

  // Validate maximum token lifetime (reject tokens issued with excessive lifetime)
  if (payload.exp - payload.iat > MAX_REAUTH_LIFETIME_MS) {
    return {
      valid: false,
      code: 'INVALID_REAUTH_PROOF',
      message: 'Re-authentication proof lifetime exceeds maximum allowed duration (10 minutes)',
    };
  }

  // User binding check
  if (payload.sub !== expectedUserId) {
    return {
      valid: false,
      code: 'REAUTH_USER_MISMATCH',
      message: 'Re-authentication proof does not belong to the authenticated user',
    };
  }

  // Purpose check
  if (payload.purpose !== expectedPurpose) {
    return {
      valid: false,
      code: 'REAUTH_PURPOSE_MISMATCH',
      message: 'Re-authentication proof was issued for a different purpose',
    };
  }

  // Shared atomic replay protection in PostgreSQL (table: consumed_reauth_tokens)
  try {
    const insertRes = await pool.query(
      `INSERT INTO consumed_reauth_tokens (jti, user_id, purpose, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (jti) DO NOTHING
       RETURNING jti`,
      [payload.jti, payload.sub, payload.purpose, new Date(payload.exp).toISOString()]
    );

    if (insertRes.rowCount === 0) {
      return {
        valid: false,
        code: 'REAUTH_PROOF_ALREADY_USED',
        message: 'Re-authentication proof has already been used. Please re-authenticate.',
      };
    }

    // Opportunistic async TTL pruning of expired nonces (fire-and-forget, non-blocking)
    pool.query('DELETE FROM consumed_reauth_tokens WHERE expires_at < NOW()').catch(() => {});

    return { valid: true };
  } catch (err) {
    console.error('Error verifying reauth proof in database:', err);
    // Fail-closed on database error
    return {
      valid: false,
      code: 'REAUTH_DATABASE_ERROR',
      message: 'Re-authentication service temporarily unavailable',
    };
  }
}
