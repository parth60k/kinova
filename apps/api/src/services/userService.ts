import { pool } from '../db/client.js';
import type { AppUser } from '@kinova/shared';

/**
 * Resolves or auto-provisions a Kinova application user from Supabase Auth identity.
 */
export async function getOrCreateAppUser(authId: string, email?: string): Promise<AppUser> {
  // Query existing user
  const existing = await pool.query(
    'SELECT id, auth_id, email, display_name, created_at, updated_at FROM users WHERE auth_id = $1',
    [authId]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    return {
      id: row.id,
      authId: row.auth_id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at.toISOString ? row.created_at.toISOString() : String(row.created_at),
      updatedAt: row.updated_at.toISOString ? row.updated_at.toISOString() : String(row.updated_at),
    };
  }

  // Auto-provision user on first authenticated request
  const displayName = email ? email.split('@')[0] : 'User';
  const inserted = await pool.query(
    `INSERT INTO users (auth_id, email, display_name)
     VALUES ($1, $2, $3)
     ON CONFLICT (auth_id) DO UPDATE SET email = EXCLUDED.email, updated_at = NOW()
     RETURNING id, auth_id, email, display_name, created_at, updated_at`,
    [authId, email || null, displayName]
  );

  const row = inserted.rows[0];
  return {
    id: row.id,
    authId: row.auth_id,
    email: row.email,
    displayName: row.display_name,
    createdAt: row.created_at.toISOString ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at.toISOString ? row.updated_at.toISOString() : String(row.updated_at),
  };
}
