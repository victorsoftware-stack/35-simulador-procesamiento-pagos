import { NextResponse } from "next/server";
import {
  authenticateApiKey,
  canPerformFinancialActions,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { refundSchema } from "@/lib/security/validation";
import { PaymentError, refundTransaction } from "@/lib/services/payment-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const apiKeyAuth = await authenticateApiKey(req, "secret");
  const sessionUser = apiKeyAuth ? null : await getSessionUser();

  if (!apiKeyAuth && !sessionUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!apiKeyAuth && !verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (sessionUser && !canPerformFinancialActions(sessionUser.role)) {
    return NextResponse.json(
      { error: "Developer role cannot issue refunds" },
      { status: 403 }
    );
  }

  let body: unknown = {};
  try {
    const text = await req.text();
    if (text) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = refundSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid refund payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const result = await refundTransaction({
      transactionId: id,
      merchantId: apiKeyAuth
        ? apiKeyAuth.merchantId
        : sessionUser?.merchantId ?? undefined,
      amountMinor: parsed.data.amountMinor,
      reason: parsed.data.reason,
      actorId: apiKeyAuth ? apiKeyAuth.keyId : sessionUser!.id,
      actorRole: sessionUser?.role === "admin" ? "admin" : "merchant",
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof PaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json({ error: "Refund failed" }, { status: 500 });
  }
}
