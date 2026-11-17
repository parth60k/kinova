const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

import { supabase } from './supabase';

/**
 * Typed API client for the Kinova Express backend.
 * Automatically attaches the Supabase access token as a Bearer header.
 */
async function getAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...options?.headers,
    },
  });

  const json = await res.json();

  if (!res.ok) {
    throw new Error(json?.error?.message || `API error: ${res.status}`);
  }

  return json;
}

export const api = {
  health: () => request<{ status: string; services: { database: string; auth: string } }>('/health'),
  me: () => request<{ success: boolean; data: { id: string; email: string; appUser: unknown } }>('/api/me'),
};
