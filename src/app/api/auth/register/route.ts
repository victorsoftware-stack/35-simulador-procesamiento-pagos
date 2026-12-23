import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { registerSchema } from "@/lib/security/validation";
import {
  generateId,
  generateWebhookSecret,
  hashPassword,
} from "@/lib/security/crypto";
import { createUserSession, verifyCsrfOrigin } from "@/lib/auth/session";
import { checkRateLimit, getClientIpFromRequest } from "@/lib/security/rate-limit";

export async function POST(req: Request) {
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const ip = getClientIpFromRequest(req);
  const rl = checkRateLimit({ key: `register:${ip}`, limit: 10, windowMs: 60_000 });
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const existing = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, parsed.data.email))
    .limit(1);

  if (existing.length > 0) {
    return NextResponse.json(
      { error: "An account with this email already exists" },
      { status: 409 }
    );
  }

  const merchantId = generateId("mrc");
  const userId = generateId("usr");
  const merchantName = parsed.data.merchantName || `${parsed.data.name} Sandbox`;
  const slugBase = merchantName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  const slug = `${slugBase || "merchant"}-${merchantId.slice(-6)}`;
  const passwordHash = await hashPassword(parsed.data.password);
  const wh = generateWebhookSecret();

  await db.transaction(async (tx) => {
    await tx.insert(schema.merchants).values({
      id: merchantId,
      name: merchantName,
      slug,
      defaultCurrency: "USD",
    });

    await tx.insert(schema.users).values({
      id: userId,
      email: parsed.data.email,
      name: parsed.data.name,
      passwordHash,
      role: "merchant",
      merchantId,
    });

    await tx.insert(schema.webhookEndpoints).values({
      id: generateId("wh"),
      merchantId,
      url: "sandbox://internal-webhook-receiver",
      isInternalSandbox: true,
      description: "Default Sandbox Webhook Inspector",
      signingSecret: wh.secret,
      secretPrefix: wh.prefix,
      eventsJson: ["*"],
      active: true,
    });
  });

  await createUserSession(userId);

  return NextResponse.json(
    {
      user: {
        id: userId,
        email: parsed.data.email,
        name: parsed.data.name,
        role: "merchant",
        merchantId,
      },
    },
    { status: 201 }
  );
}
