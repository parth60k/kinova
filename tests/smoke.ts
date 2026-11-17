/**
 * Phase 1 Smoke Test Script
 * Tests:
 * 1. PostgreSQL connectivity and schema
 * 2. API /health endpoint
 * 3. Protected endpoint rejection (401)
 * 4. Supabase Auth + JWT verification on /api/me
 * 5. Database user auto-provisioning
 */
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const apiUrl = process.env.TEST_API_URL || 'http://localhost:3001';
const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY!;
const databaseUrl = process.env.DATABASE_URL!;

const results: { test: string; status: 'PASS' | 'FAIL'; details?: string }[] = [];

function record(test: string, passed: boolean, details?: string) {
  results.push({ test, status: passed ? 'PASS' : 'FAIL', details });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${test}${details ? ` - ${details}` : ''}`);
}

async function run() {
  console.log('========================================================');
  console.log('Kinova Phase 1 Verification & Smoke Tests');
  console.log(`Target API: ${apiUrl}`);
  console.log(`Target Supabase: ${supabaseUrl}`);
  console.log('========================================================\n');

  // 1. Direct Database Test
  console.log('--- Step 1: Testing PostgreSQL Connectivity ---');
  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    const res = await pool.query('SELECT NOW() as now, current_database() as db');
    record('PostgreSQL Connection', true, `Connected to database: ${res.rows[0].db}`);

    const tableRes = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('users', '_migrations')"
    );
    const tables = tableRes.rows.map((r: { table_name: string }) => r.table_name);
    record('PostgreSQL Migration Tables', tables.includes('users') && tables.includes('_migrations'), `Found tables: ${tables.join(', ')}`);
  } catch (err: any) {
    record('PostgreSQL Connection', false, err.message);
  }

  // 2. API /health endpoint
  console.log('\n--- Step 2: Testing API /health ---');
  try {
    const res = await fetch(`${apiUrl}/health`);
    const json = await res.json();
    const passed = res.status === 200 && json.status === 'ok' && json.services.database === 'connected';
    record('API /health Endpoint', passed, `HTTP ${res.status}, status=${json.status}, db=${json.services?.database}`);
  } catch (err: any) {
    record('API /health Endpoint', false, `Failed to reach ${apiUrl}/health: ${err.message}`);
  }

  // 3. Protected endpoint rejection without auth
  console.log('\n--- Step 3: Testing Unauthorized Access Rejection ---');
  try {
    const res = await fetch(`${apiUrl}/api/me`);
    const json = await res.json();
    const passed = res.status === 401 && json.success === false;
    record('Protected Route Rejection (401)', passed, `HTTP ${res.status}, code=${json.error?.code}`);
  } catch (err: any) {
    record('Protected Route Rejection (401)', false, err.message);
  }

  // 4. Supabase Auth user creation & token verification
  console.log('\n--- Step 4: Testing Supabase Auth & JWT Verification ---');
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const testEmail = `smoke_test_${Date.now()}@kinova.care`;
  const testPassword = 'Password123!@#';

  let accessToken = '';
  let authUserId = '';

  try {
    // Create pre-confirmed user via admin API to avoid Supabase free-tier SMTP email rate limits
    const { data: userData, error: userErr } = await supabaseAdmin.auth.admin.createUser({
      email: testEmail,
      password: testPassword,
      email_confirm: true,
    });

    if (userErr) {
      record('Supabase User Provisioning', false, userErr.message);
    } else {
      authUserId = userData.user.id;
      record('Supabase User Provisioning', true, `Created pre-confirmed user: ${authUserId}`);

      // Now authenticate via public client like frontend does
      const { data: signInData, error: signInErr } = await supabaseClient.auth.signInWithPassword({
        email: testEmail,
        password: testPassword,
      });

      if (signInErr || !signInData.session) {
        record('Supabase Client Sign-In', false, signInErr?.message || 'No session returned');
      } else {
        accessToken = signInData.session.access_token;
        record('Supabase Client Sign-In', true, 'Acquired JWT Bearer access token');
      }
    }
  } catch (err: any) {
    record('Supabase Auth Operations', false, err.message);
  }

  // 5. Authenticated call to /api/me with Bearer token
  if (accessToken) {
    console.log('\n--- Step 5: Testing Authenticated Request to /api/me ---');
    try {
      const res = await fetch(`${apiUrl}/api/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const json = await res.json();
      const passed = res.status === 200 && json.success === true && json.data.id === authUserId;
      record('API /api/me Authenticated Access', passed, `HTTP ${res.status}, appUser.authId=${json.data?.appUser?.authId}`);

      // Verify record exists in PostgreSQL users table
      const dbCheck = await pool.query('SELECT id, auth_id, email FROM users WHERE auth_id = $1', [authUserId]);
      const dbPassed = dbCheck.rows.length === 1 && dbCheck.rows[0].email === testEmail;
      record('PostgreSQL App User Auto-Provisioning', dbPassed, `User row id: ${dbCheck.rows[0]?.id}`);
    } catch (err: any) {
      record('API /api/me Authenticated Access', false, err.message);
    }
  }

  await pool.end();

  // Summary
  console.log('\n========================================================');
  console.log('Smoke Test Summary');
  console.log('========================================================');
  const allPassed = results.every(r => r.status === 'PASS');
  console.log(`Total tests: ${results.length}`);
  console.log(`Passed: ${results.filter(r => r.status === 'PASS').length}`);
  console.log(`Failed: ${results.filter(r => r.status === 'FAIL').length}`);
  console.log(`Overall Status: ${allPassed ? 'ALL TESTS PASSED ✅' : 'FAILURES DETECTED ❌'}`);
  console.log('========================================================');
}

run();
