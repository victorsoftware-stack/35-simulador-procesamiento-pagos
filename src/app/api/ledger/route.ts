import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getSessionUser } from "@/lib/auth/session";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  const entries = await db
    .select()
    .from(schema.ledgerEntries)
    .where(
      user.role !== "admin" && user.merchantId
        ? eq(schema.ledgerEntries.merchantId, user.merchantId)
        : undefined
    )
    .orderBy(desc(schema.ledgerEntries.createdAt))
    .limit(200);

  let totalDebits = 0;
  let totalCredits = 0;
  for (const e of entries) {
    if (e.direction === "debit") totalDebits += e.amountMinor;
    else totalCredits += e.amountMinor;
  }

  return NextResponse.json({
    entries,
    summary: {
      totalDebits,
      totalCredits,
      balanced: totalDebits === totalCredits,
    },
  });
}
