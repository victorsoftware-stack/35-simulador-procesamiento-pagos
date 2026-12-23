import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import {
  canPerformFinancialActions,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { createPaymentLinkSchema } from "@/lib/security/validation";
import { generateId } from "@/lib/security/crypto";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  const links = await db
    .select()
    .from(schema.paymentLinks)
    .where(
      user.role !== "admin" && user.merchantId
        ? eq(schema.paymentLinks.merchantId, user.merchantId)
        : undefined
    )
    .orderBy(desc(schema.paymentLinks.createdAt));

  return NextResponse.json({ links });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user || !user.merchantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (!canPerformFinancialActions(user.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to create payment links" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createPaymentLinkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const id = generateId("pl");
  const slugBase = parsed.data.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 28);
  const slug = `${slugBase || "pay"}-${id.slice(-6)}`;

  const db = getDb();
  const [link] = await db
    .insert(schema.paymentLinks)
    .values({
      id,
      merchantId: user.merchantId,
      slug,
      title: parsed.data.title,
      description: parsed.data.description,
      amountMinor: parsed.data.amountMinor,
      currency: parsed.data.currency,
      captureMethod: parsed.data.captureMethod,
      reusable: parsed.data.reusable,
      active: true,
    })
    .returning();

  return NextResponse.json({ link }, { status: 201 });
}
