import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { createPaymentSchema } from "@/lib/security/validation";
import {
  authenticateApiKey,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { checkRateLimit, getClientIpFromRequest } from "@/lib/security/rate-limit";
import { PaymentError, processPayment } from "@/lib/services/payment-service";
import type { SupportedCurrency } from "@/lib/payment-engine/ledger";

export async function GET(req: Request) {
  const apiKeyAuth = await authenticateApiKey(req, "secret");
  const sessionUser = apiKeyAuth ? null : await getSessionUser();

  if (!apiKeyAuth && !sessionUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getDb();
  const url = new URL(req.url);
  const statusFilter = url.searchParams.get("status");
  const currencyFilter = url.searchParams.get("currency");

  const conditions = [];
  if (apiKeyAuth) {
    conditions.push(eq(schema.transactions.merchantId, apiKeyAuth.merchantId));
  } else if (sessionUser && sessionUser.role !== "admin") {
    if (!sessionUser.merchantId) {
      return NextResponse.json({ transactions: [] });
    }
    conditions.push(eq(schema.transactions.merchantId, sessionUser.merchantId));
  }

  if (statusFilter && statusFilter !== "all") {
    conditions.push(eq(schema.transactions.status, statusFilter));
  }
  if (currencyFilter && currencyFilter !== "all") {
    conditions.push(eq(schema.transactions.currency, currencyFilter));
  }

  const rows = await db
    .select({
      transaction: schema.transactions,
      token: schema.paymentMethodTokens,
    })
    .from(schema.transactions)
    .leftJoin(
      schema.paymentMethodTokens,
      eq(schema.transactions.paymentMethodTokenId, schema.paymentMethodTokens.id)
    )
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(schema.transactions.createdAt))
    .limit(100);

  return NextResponse.json({
    transactions: rows.map((r) => ({
      ...r.transaction,
      paymentMethod: r.token
        ? {
            type: r.token.type,
            brand: r.token.brand,
            last4: r.token.last4,
            expMonth: r.token.expMonth,
            expYear: r.token.expYear,
            holderName: r.token.holderName,
            bankName: r.token.bankName,
          }
        : null,
    })),
  });
}

export async function POST(req: Request) {
  const ip = getClientIpFromRequest(req);
  const rl = checkRateLimit({ key: `pay:${ip}`, limit: 40, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded (anti-card-testing protection)" },
      { status: 429 }
    );
  }

  const apiKeyAuth = await authenticateApiKey(req, "any");
  if (!apiKeyAuth && !verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payment payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const data = parsed.data;
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;

  // Resolve target merchant & optional Payment Link (server-side financial integrity!)
  let merchantId = apiKeyAuth?.merchantId ?? null;
  let paymentLinkId: string | null = null;
  let finalAmountMinor = data.amountMinor;
  let finalCurrency = data.currency as SupportedCurrency;
  let finalCaptureMethod = data.captureMethod;
  let finalDescription = data.description;

  if (data.paymentLinkSlug) {
    const linkRows = await db
      .select()
      .from(schema.paymentLinks)
      .where(eq(schema.paymentLinks.slug, data.paymentLinkSlug))
      .limit(1);

    if (linkRows.length === 0 || !linkRows[0].active) {
      return NextResponse.json(
        { error: "Payment link not found or inactive" },
        { status: 404 }
      );
    }
    const link = linkRows[0];
    merchantId = link.merchantId;
    paymentLinkId = link.id;
    // Enforce server-side amount/currency/capture from DB link (never trust client!)
    finalAmountMinor = link.amountMinor;
    finalCurrency = link.currency as SupportedCurrency;
    finalCaptureMethod = link.captureMethod as "automatic" | "manual";
    finalDescription = link.title;
  } else if (!merchantId) {
    const targetSlug = data.merchantSlug || "acme-demo";
    const mRows = await db
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.slug, targetSlug))
      .limit(1);
    if (mRows.length === 0) {
      // Fallback to first merchant in sandbox
      const anyMerchant = await db.select().from(schema.merchants).limit(1);
      if (anyMerchant.length === 0) {
        return NextResponse.json(
          { error: "No sandbox merchant configured" },
          { status: 404 }
        );
      }
      merchantId = anyMerchant[0].id;
    } else {
      merchantId = mRows[0].id;
    }
  }

  try {
    const result = await processPayment({
      merchantId,
      paymentLinkId,
      idempotencyKey,
      amountMinor: finalAmountMinor,
      currency: finalCurrency,
      captureMethod: finalCaptureMethod,
      methodType: data.methodType,
      customerEmail: data.customerEmail,
      description: finalDescription,
      explicitScenario: data.explicitScenario,
      card: data.card,
      pse: data.pse,
      qrWallet: data.qrWallet,
      metadata: data.metadata,
      actorType: apiKeyAuth ? "api" : "customer",
      actorId: apiKeyAuth?.keyId ?? null,
    });

    return NextResponse.json(result, {
      status: result.idempotentReplay ? 200 : 201,
      headers: result.idempotentReplay ? { "X-Idempotent-Replay": "true" } : {},
    });
  } catch (err) {
    if (err instanceof PaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    console.error("Payment processing error:", err);
    return NextResponse.json(
      { error: "Internal payment processing error" },
      { status: 500 }
    );
  }
}
