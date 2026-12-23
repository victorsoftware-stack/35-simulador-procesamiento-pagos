import { NextResponse } from "next/server";
import {
  authenticateApiKey,
  canPerformFinancialActions,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { captureTransaction, PaymentError } from "@/lib/services/payment-service";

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
      { error: "Developer role cannot capture payments" },
      { status: 403 }
    );
  }

  try {
    const transaction = await captureTransaction({
      transactionId: id,
      merchantId: apiKeyAuth
        ? apiKeyAuth.merchantId
        : sessionUser?.merchantId ?? undefined,
      actorId: apiKeyAuth ? apiKeyAuth.keyId : sessionUser!.id,
      actorRole: sessionUser?.role === "admin" ? "admin" : "merchant",
    });
    return NextResponse.json({ transaction });
  } catch (err) {
    if (err instanceof PaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json({ error: "Capture failed" }, { status: 500 });
  }
}
