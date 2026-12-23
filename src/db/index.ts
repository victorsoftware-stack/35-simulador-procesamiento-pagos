import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { Pool as PgPool } from "pg";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import ws from "ws";
import * as schema from "./schema";

type DbClient = ReturnType<typeof drizzlePg<typeof schema>>;

let _db: DbClient | null = null;
let _pool: NeonPool | PgPool | null = null;

function isNeonUrl(url: string): boolean {
  return url.includes("neon.tech") || url.includes("neon.build");
}

function createDb(): DbClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not configured. Please set DATABASE_URL in your environment."
    );
  }

  if (isNeonUrl(connectionString)) {
    // Configure WebSocket constructor for Node.js serverless environments
    if (typeof WebSocket === "undefined") {
      neonConfig.webSocketConstructor = ws;
    }
    const pool = new NeonPool({ connectionString });
    _pool = pool;
    return drizzleNeon(pool, { schema }) as unknown as DbClient;
  }

  // Standard PostgreSQL pool (used in local dev & GitHub Actions CI)
  const pool = new PgPool({
    connectionString,
    max: 10,
  });
  _pool = pool;
  return drizzlePg(pool, { schema });
}

/**
 * Lazy-initialized Drizzle ORM database client.
 * Safe for Next.js build-time module evaluation when DATABASE_URL is absent.
 */
export function getDb(): DbClient {
  if (!_db) {
    _db = createDb();
  }
  return _db;
}

export async function closeDb(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = null;
    _db = null;
  }
}

export { schema };
