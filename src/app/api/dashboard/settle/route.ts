import { NextResponse } from "next/server";
import {
  canPerformFinancialActions,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import {
  PaymentError,
  settleMerchantBalance,
} from "@/lib/services/payment-service";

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
      { error: "Developer role cannot trigger settlement" },
      { status: 403 }
    );
  }

  try {
    const result = await settleMerchantBalance(user.merchantId);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof PaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json({ error: "Settlement failed" }, { status: 500 });
  }
}
