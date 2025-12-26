require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { pool } = require("./pool");

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations(
      id SERIAL PRIMARY KEY,
      filename TEXT UNIQUE NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await ensureMigrationsTable(client);

    const dir = path.join(__dirname, "migrations");
    const files = fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort();

    for (const filename of files) {
      const exists = await client.query("SELECT 1 FROM schema_migrations WHERE filename=$1", [filename]);
      if (exists.rowCount) continue;

      const sql = fs.readFileSync(path.join(dir, filename), "utf-8");
      console.log("Applying migration:", filename);
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations(filename) VALUES($1)", [filename]);
    }

    await client.query("COMMIT");
    console.log("Migrations OK");
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("Migration failed:", e);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
