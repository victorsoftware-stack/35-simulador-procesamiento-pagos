import { NextResponse } from "next/server";
import {
  canPerformFinancialActions,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { disputeTransaction, PaymentError } from "@/lib/services/payment-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const sessionUser = await getSessionUser();

  if (!sessionUser) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (!canPerformFinancialActions(sessionUser.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions" },
      { status: 403 }
    );
  }

  try {
    const transaction = await disputeTransaction({
      transactionId: id,
      merchantId: sessionUser.merchantId ?? undefined,
      actorId: sessionUser.id,
      actorRole: sessionUser.role === "admin" ? "admin" : "merchant",
    });
    return NextResponse.json({ transaction });
  } catch (err) {
    if (err instanceof PaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json({ error: "Dispute simulation failed" }, { status: 500 });
  }
}
