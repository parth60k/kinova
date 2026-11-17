/**
 * Migrate runner — applies SQL migrations in order.
 *
 * Usage: npx tsx db/migrate.ts
 *
 * Reads DATABASE_URL from .env, connects, and applies any unapplied
 * migrations from db/migrations/ in filename order.
 */
import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const { Pool } = pg;

async function migrate() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('❌ DATABASE_URL not set');
    process.exit(1);
  }

  const pool = new Pool({ connectionString: databaseUrl });

  try {
    // Ensure _migrations table exists
    await pool.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id          SERIAL PRIMARY KEY,
        name        TEXT NOT NULL UNIQUE,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Find already-applied migrations
    const { rows: applied } = await pool.query('SELECT name FROM _migrations ORDER BY name');
    const appliedSet = new Set(applied.map((r: { name: string }) => r.name));

    // Read migration files
    const migrationsDir = path.resolve(__dirname, 'migrations');
    const files = fs.readdirSync(migrationsDir)
      .filter(f => f.endsWith('.sql'))
      .sort();

    let count = 0;
    for (const file of files) {
      const name = file.replace('.sql', '');
      if (appliedSet.has(name)) {
        console.log(`  ⏭  ${file} (already applied)`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      console.log(`  ▶  Applying ${file}...`);

      await pool.query('BEGIN');
      try {
        await pool.query(sql);
        await pool.query('INSERT INTO _migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [name]);
        await pool.query('COMMIT');
        console.log(`  ✅ ${file} applied`);
        count++;
      } catch (err) {
        await pool.query('ROLLBACK');
        console.error(`  ❌ ${file} failed:`, err);
        process.exit(1);
      }
    }

    console.log(`\nMigrations complete: ${count} applied, ${appliedSet.size} already up to date.`);
  } finally {
    await pool.end();
  }
}

migrate();
