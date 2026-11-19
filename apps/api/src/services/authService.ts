import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';

export interface VerifyCredentialsResult {
  valid: boolean;
  userId?: string;
  email?: string;
  error?: string;
}

let mockCredentialVerifier: ((email: string, password: string) => Promise<VerifyCredentialsResult>) | null = null;

/** Sets a mock credential verifier for unit testing without network calls */
export function setMockCredentialVerifier(
  fn: ((email: string, password: string) => Promise<VerifyCredentialsResult>) | null
): void {
  mockCredentialVerifier = fn;
}

/**
 * Validates user credentials against Supabase Auth using an ephemeral, unprivileged client.
 * Guarantees that the shared server-side admin client session state is never touched or mutated.
 */
export async function verifyUserCredentials(
  email: string,
  password: string
): Promise<VerifyCredentialsResult> {
  if (mockCredentialVerifier) {
    return mockCredentialVerifier(email, password);
  }

  const ephemeralClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data, error } = await ephemeralClient.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return {
      valid: false,
      error: error?.message || 'Invalid credentials',
    };
  }

  return {
    valid: true,
    userId: data.user.id,
    email: data.user.email,
  };
}
