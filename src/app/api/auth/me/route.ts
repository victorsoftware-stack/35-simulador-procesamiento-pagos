import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth/session";
import { getDb, schema } from "@/db";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ user: null, merchant: null });
  }

  let merchant = null;
  if (user.merchantId) {
    const db = getDb();
    const rows = await db
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.id, user.merchantId))
      .limit(1);
    merchant = rows[0] ?? null;
  }

  return NextResponse.json({ user, merchant });
}
