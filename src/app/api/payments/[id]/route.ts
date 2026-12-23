import { NextResponse } from "next/server";
import { asc, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { authenticateApiKey, getSessionUser } from "@/lib/auth/session";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const apiKeyAuth = await authenticateApiKey(req, "secret");
  const sessionUser = apiKeyAuth ? null : await getSessionUser();

  if (!apiKeyAuth && !sessionUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  const txRows = await db
    .select()
    .from(schema.transactions)
    .where(eq(schema.transactions.id, id))
    .limit(1);

  if (txRows.length === 0) {
    return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
  }
  const tx = txRows[0];

  // Strict Anti-IDOR tenant check
  if (apiKeyAuth && tx.merchantId !== apiKeyAuth.merchantId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (
    sessionUser &&
    sessionUser.role !== "admin" &&
    tx.merchantId !== sessionUser.merchantId
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const [events, refunds, tokenRows, ledger] = await Promise.all([
    db
      .select()
      .from(schema.transactionEvents)
      .where(eq(schema.transactionEvents.transactionId, tx.id))
      .orderBy(asc(schema.transactionEvents.createdAt)),
    db
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.transactionId, tx.id))
      .orderBy(desc(schema.refunds.createdAt)),
    tx.paymentMethodTokenId
      ? db
          .select()
          .from(schema.paymentMethodTokens)
          .where(eq(schema.paymentMethodTokens.id, tx.paymentMethodTokenId))
          .limit(1)
      : Promise.resolve([]),
    db
      .select()
      .from(schema.ledgerEntries)
      .where(eq(schema.ledgerEntries.transactionId, tx.id))
      .orderBy(asc(schema.ledgerEntries.createdAt)),
  ]);

  const token = tokenRows[0] ?? null;

  return NextResponse.json({
    transaction: tx,
    paymentMethod: token
      ? {
          type: token.type,
          brand: token.brand,
          last4: token.last4,
          expMonth: token.expMonth,
          expYear: token.expYear,
          holderName: token.holderName,
          bankName: token.bankName,
        }
      : null,
    events,
    refunds,
    ledgerEntries: ledger,
  });
}
