import { closeDb, getDb } from "./postgres";

async function main() {
  try {
    // getDb() executes idempotent CREATE TABLE IF NOT EXISTS, ALTER TABLE ADD COLUMN IF NOT EXISTS,
    // and CREATE INDEX IF NOT EXISTS across PostgreSQL, Supabase Pooler, TiDB Cloud, and CockroachDB.
    await getDb();
    console.log(
      "[turecode:db] Schema tables, columns, and free-tier indexes synced successfully."
    );
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error("[turecode:db] Push error:", err);
  process.exit(1);
});
