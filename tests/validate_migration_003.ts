/**
 * Migration 003 Comprehensive Contract & Structural SQL Validation
 *
 * Genuinely validates db/migrations/003_reauth_replay_protection.sql:
 * - Parses SQL statements into structured definitions
 * - Validates consumed_reauth_tokens table, primary key, column types, and foreign keys
 * - Cross-references users(id) against db/migrations/001_init.sql
 * - Validates rate_limits table, primary key, column types, and indexes
 * - Validates TTL indexes for opportunistic pruning
 * - Validates non-destructive execution and migration registration
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const migration001Path = path.resolve(__dirname, '../db/migrations/001_init.sql');
const migration003Path = path.resolve(__dirname, '../db/migrations/003_reauth_replay_protection.sql');

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('========================================================');
console.log('Kinova: Migration 003 Structural & SQL Validation');
console.log('========================================================\n');

assert(fs.existsSync(migration001Path), 'Prerequisite migration 001_init.sql exists');
assert(fs.existsSync(migration003Path), 'Migration file 003_reauth_replay_protection.sql exists');

const sql001 = fs.readFileSync(migration001Path, 'utf8');
const sql003 = fs.readFileSync(migration003Path, 'utf8');

// Helper to extract a table definition body by table name
function extractTableDef(sql: string, tableName: string): string | null {
  const regex = new RegExp(`CREATE\\s+TABLE(?:\\s+IF\\s+NOT\\s+EXISTS)?\\s+${tableName}\\s*\\((([\\s\\S]*?)(?:\\n\\);|\\);))`, 'i');
  const match = sql.match(regex);
  return match ? match[1] : null;
}

// 1. Table consumed_reauth_tokens validation
console.log('--- 1. Table: consumed_reauth_tokens ---');
const reauthTableDef = extractTableDef(sql003, 'consumed_reauth_tokens');
assert(reauthTableDef !== null, 'Table "consumed_reauth_tokens" defined in migration');

if (reauthTableDef) {
  // Columns
  assert(/\bjti\s+TEXT\s+PRIMARY\s+KEY\b/i.test(reauthTableDef), 'Column "jti" is TEXT PRIMARY KEY');
  assert(/\buser_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+users\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE\b/i.test(reauthTableDef),
    'Column "user_id" is UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE');
  assert(/\bpurpose\s+TEXT\s+NOT\s+NULL\b/i.test(reauthTableDef), 'Column "purpose" is TEXT NOT NULL');
  assert(/\bexpires_at\s+TIMESTAMPTZ\s+NOT\s+NULL\b/i.test(reauthTableDef), 'Column "expires_at" is TIMESTAMPTZ NOT NULL');
  assert(/\bconsumed_at\s+TIMESTAMPTZ\s+NOT\s+NULL\s+DEFAULT\s+NOW\(\)/i.test(reauthTableDef),
    'Column "consumed_at" is TIMESTAMPTZ NOT NULL DEFAULT NOW()');
}

// 2. Cross-Migration Foreign Key Integrity
console.log('\n--- 2. Cross-Migration Foreign Key Target Verification ---');
const usersTableDef = extractTableDef(sql001, 'users');
assert(usersTableDef !== null, 'Referenced table "users" defined in migration 001_init.sql');
assert(
  usersTableDef !== null && /\bid\s+UUID\s+PRIMARY\s+KEY\b/i.test(usersTableDef),
  'Referenced column users.id is UUID PRIMARY KEY in migration 001_init.sql'
);

// 3. Table rate_limits validation
console.log('\n--- 3. Table: rate_limits ---');
const rateLimitsTableDef = extractTableDef(sql003, 'rate_limits');
assert(rateLimitsTableDef !== null, 'Table "rate_limits" defined in migration');

if (rateLimitsTableDef) {
  assert(/\bkey\s+TEXT\s+PRIMARY\s+KEY\b/i.test(rateLimitsTableDef), 'Column "key" is TEXT PRIMARY KEY');
  assert(/\bpoints\s+INT\s+NOT\s+NULL\s+DEFAULT\s+1\b/i.test(rateLimitsTableDef), 'Column "points" is INT NOT NULL DEFAULT 1');
  assert(/\bexpire_at\s+TIMESTAMPTZ\s+NOT\s+NULL\b/i.test(rateLimitsTableDef), 'Column "expire_at" is TIMESTAMPTZ NOT NULL');
}

// 4. Index definitions
console.log('\n--- 4. TTL and Performance Indexes ---');
assert(
  /CREATE\s+INDEX(?:\s+IF\s+NOT\s+EXISTS)?\s+idx_consumed_reauth_tokens_expires\s+ON\s+consumed_reauth_tokens\s*\(\s*expires_at\s*\)/i.test(sql003),
  'Index "idx_consumed_reauth_tokens_expires" on consumed_reauth_tokens(expires_at)'
);
assert(
  /CREATE\s+INDEX(?:\s+IF\s+NOT\s+EXISTS)?\s+idx_rate_limits_expire_at\s+ON\s+rate_limits\s*\(\s*expire_at\s*\)/i.test(sql003),
  'Index "idx_rate_limits_expire_at" on rate_limits(expire_at)'
);

// 5. Non-Destructive and Migration Tracking Safety
console.log('\n--- 5. Non-Destructive Forward-Only Safety ---');
assert(!/\bDROP\s+TABLE\b/i.test(sql003), 'Non-destructive: Zero DROP TABLE statements');
assert(!/\bDROP\s+COLUMN\b/i.test(sql003), 'Non-destructive: Zero DROP COLUMN statements');
assert(!/\bTRUNCATE\b/i.test(sql003), 'Non-destructive: Zero TRUNCATE statements');
assert(
  /INSERT\s+INTO\s+_migrations\s*\(\s*name\s*\)\s*VALUES\s*\(\s*'003_reauth_replay_protection'\s*\)\s*ON\s+CONFLICT\s*\(\s*name\s*\)\s*DO\s+NOTHING/i.test(sql003),
  'Migration tracking registration: recorded into _migrations table with ON CONFLICT DO NOTHING'
);

console.log('\n========================================================');
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log('========================================================');

if (failed > 0) {
  process.exit(1);
}
