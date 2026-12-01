// Creates the database named in DATABASE_URL (if missing), then its tables and
// default data. Usage: npm run db:setup
import "../server/env";
import pg from "pg";
import { closeDatabase, describeDbError, initDatabase } from "../server/db";

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Add it to .env.local (see .env.example).");
  }

  const target = new URL(connectionString);
  const dbName = decodeURIComponent(target.pathname.slice(1));
  if (!dbName) throw new Error("DATABASE_URL must include a database name.");

  // CREATE DATABASE has to run from another database on the same server.
  const maintenance = new URL(connectionString);
  maintenance.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: maintenance.toString() });
  await admin.connect();
  try {
    const { rowCount } = await admin.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName],
    );
    if (rowCount === 0) {
      await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
      console.log(`Created database "${dbName}".`);
    } else {
      console.log(`Database "${dbName}" already exists.`);
    }
  } finally {
    await admin.end();
  }

  await initDatabase();
  await closeDatabase();
}

main().catch((err) => {
  console.error(`Database setup failed: ${describeDbError(err)}`);
  process.exit(1);
});
