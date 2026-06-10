const fs = require('fs');
const path = require('path');
const pool = require('./connection');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

async function ensureSchemaMigrationsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id SERIAL PRIMARY KEY,
      filename VARCHAR(255) UNIQUE NOT NULL,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

async function getAppliedMigrations() {
  const res = await pool.query('SELECT filename FROM schema_migrations');
  return res.rows.map(row => row.filename);
}

async function applyMigration(filename, sql) {
  await pool.query(sql);
  await pool.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
}

async function runMigrations() {
  await ensureSchemaMigrationsTable();
  const applied = await getAppliedMigrations();
  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    if (!applied.includes(file)) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      console.log(`Applying migration: ${file}`);
      await applyMigration(file, sql);
    }
  }
  console.log('All migrations applied.');
  await pool.end();
}

if (require.main === module) {
  runMigrations().catch(err => {
    console.error('Migration error:', err);
    process.exit(1);
  });
}
