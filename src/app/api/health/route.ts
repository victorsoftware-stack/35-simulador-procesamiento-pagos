import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export async function GET() {
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return NextResponse.json({
      status: "ok",
      service: "korapay-sandbox",
      mode: "sandbox",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "degraded",
        service: "korapay-sandbox",
        database: "disconnected",
        error: err instanceof Error ? err.message : "DB error",
      },
      { status: 503 }
    );
  }
}
