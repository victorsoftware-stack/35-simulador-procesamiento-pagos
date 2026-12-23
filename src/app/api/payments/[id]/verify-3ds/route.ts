import { NextResponse } from "next/server";
import { verify3dsSchema } from "@/lib/security/validation";
import { checkRateLimit, getClientIpFromRequest } from "@/lib/security/rate-limit";
import {
  PaymentError,
  verifyThreeDsChallenge,
} from "@/lib/services/payment-service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const ip = getClientIpFromRequest(req);
  const rl = checkRateLimit({ key: `3ds:${ip}:${id}`, limit: 15, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many 3DS attempts" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = verify3dsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid 3DS payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const transaction = await verifyThreeDsChallenge({
      transactionId: id,
      action: parsed.data.action,
      otp: parsed.data.otp,
    });
    return NextResponse.json({ transaction });
  } catch (err) {
    if (err instanceof PaymentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { error: "3DS verification error" },
      { status: 500 }
    );
  }
}
