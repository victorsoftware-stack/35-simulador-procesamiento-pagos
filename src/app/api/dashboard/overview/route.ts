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
  const isAdmin = user.role === "admin";
  const merchantId = user.merchantId;

  const merchantRows = merchantId
    ? await db
        .select()
        .from(schema.merchants)
        .where(eq(schema.merchants.id, merchantId))
        .limit(1)
    : [];
  const merchant = merchantRows[0] ?? null;

  const txs = await db
    .select()
    .from(schema.transactions)
    .where(
      !isAdmin && merchantId
        ? eq(schema.transactions.merchantId, merchantId)
        : undefined
    )
    .orderBy(desc(schema.transactions.createdAt))
    .limit(200);

  let grossVolumeMinor = 0;
  let totalFeesMinor = 0;
  let totalRefundedMinor = 0;
  let approvedCount = 0;
  let declinedOrFailedCount = 0;
  let disputedCount = 0;
  let riskSum = 0;

  for (const t of txs) {
    riskSum += t.riskScore;
    if (
      t.status === "succeeded" ||
      t.status === "captured" ||
      t.status === "partially_refunded" ||
      t.status === "refunded" ||
      t.status === "disputed"
    ) {
      approvedCount++;
      grossVolumeMinor += t.capturedAmountMinor;
      totalFeesMinor += t.feeMinor;
      totalRefundedMinor += t.refundedAmountMinor;
    } else if (t.status === "authorized") {
      approvedCount++;
    } else if (t.status === "declined" || t.status === "failed") {
      declinedOrFailedCount++;
    }
    if (t.status === "disputed") disputedCount++;
  }

  const totalAttempts = approvedCount + declinedOrFailedCount;
  const approvalRate =
    totalAttempts > 0 ? Math.round((approvedCount / totalAttempts) * 1000) / 10 : 100;
  const avgRiskScore = txs.length > 0 ? Math.round(riskSum / txs.length) : 0;

  return NextResponse.json({
    user,
    merchant,
    kpis: {
      totalTransactions: txs.length,
      grossVolumeMinor,
      totalFeesMinor,
      totalRefundedMinor,
      netVolumeMinor: grossVolumeMinor - totalFeesMinor - totalRefundedMinor,
      approvalRate,
      disputedCount,
      avgRiskScore,
      pendingBalanceMinor: merchant?.pendingBalanceMinor ?? 0,
      availableBalanceMinor: merchant?.availableBalanceMinor ?? 0,
    },
    recentTransactions: txs.slice(0, 8),
  });
}
