import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { getSessionUser, verifyCsrfOrigin } from "@/lib/auth/session";
import { updateMerchantConfigSchema } from "@/lib/security/validation";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (user.role !== "admin") {
    return NextResponse.json(
      { error: "Admin role required" },
      { status: 403 }
    );
  }

  const db = getDb();
  const merchants = await db
    .select()
    .from(schema.merchants)
    .orderBy(desc(schema.merchants.createdAt));

  return NextResponse.json({ merchants });
}

export async function PATCH(req: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (user.role !== "admin") {
    return NextResponse.json(
      { error: "Admin role required" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateMerchantConfigSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const [updated] = await db
    .update(schema.merchants)
    .set({
      feePercentBps: parsed.data.feePercentBps,
      feeFixedMinor: parsed.data.feeFixedMinor,
      maxTxAmountMinor: parsed.data.maxTxAmountMinor,
      velocityLimitPerHour: parsed.data.velocityLimitPerHour,
      updatedAt: new Date(),
    })
    .where(eq(schema.merchants.id, parsed.data.merchantId))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Merchant not found" }, { status: 404 });
  }

  return NextResponse.json({ merchant: updated });
}
