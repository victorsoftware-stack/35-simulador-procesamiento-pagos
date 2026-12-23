import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import {
  canManageDeveloperSettings,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { createWebhookEndpointSchema } from "@/lib/security/validation";
import { generateId, generateWebhookSecret } from "@/lib/security/crypto";
import { validateWebhookUrlWithDns } from "@/lib/security/ssrf";

export async function GET() {
  const user = await getSessionUser();
  if (!user || !user.merchantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageDeveloperSettings(user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const db = getDb();
  const [endpoints, deliveries, inbox] = await Promise.all([
    db
      .select({
        id: schema.webhookEndpoints.id,
        url: schema.webhookEndpoints.url,
        isInternalSandbox: schema.webhookEndpoints.isInternalSandbox,
        description: schema.webhookEndpoints.description,
        secretPrefix: schema.webhookEndpoints.secretPrefix,
        eventsJson: schema.webhookEndpoints.eventsJson,
        active: schema.webhookEndpoints.active,
        createdAt: schema.webhookEndpoints.createdAt,
      })
      .from(schema.webhookEndpoints)
      .where(eq(schema.webhookEndpoints.merchantId, user.merchantId))
      .orderBy(desc(schema.webhookEndpoints.createdAt)),
    db
      .select()
      .from(schema.webhookDeliveries)
      .where(eq(schema.webhookDeliveries.merchantId, user.merchantId))
      .orderBy(desc(schema.webhookDeliveries.createdAt))
      .limit(50),
    db
      .select()
      .from(schema.sandboxWebhookInbox)
      .where(eq(schema.sandboxWebhookInbox.merchantId, user.merchantId))
      .orderBy(desc(schema.sandboxWebhookInbox.receivedAt))
      .limit(30),
  ]);

  return NextResponse.json({ endpoints, deliveries, inbox });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user || !user.merchantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!verifyCsrfOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (!canManageDeveloperSettings(user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createWebhookEndpointSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  let targetUrl = "sandbox://internal-webhook-receiver";
  if (!parsed.data.isInternalSandbox) {
    if (!parsed.data.url) {
      return NextResponse.json(
        { error: "Webhook URL is required for external endpoints" },
        { status: 400 }
      );
    }
    const ssrf = await validateWebhookUrlWithDns(parsed.data.url);
    if (!ssrf.valid) {
      return NextResponse.json(
        { error: `Invalid webhook URL (Anti-SSRF): ${ssrf.reason}` },
        { status: 400 }
      );
    }
    targetUrl = parsed.data.url;
  }

  const wh = generateWebhookSecret();
  const db = getDb();

  const [endpoint] = await db
    .insert(schema.webhookEndpoints)
    .values({
      id: generateId("wh"),
      merchantId: user.merchantId,
      url: targetUrl,
      isInternalSandbox: parsed.data.isInternalSandbox,
      description:
        parsed.data.description ||
        (parsed.data.isInternalSandbox
          ? "Internal Sandbox Webhook Inspector"
          : "External HTTPS Webhook"),
      signingSecret: wh.secret,
      secretPrefix: wh.prefix,
      eventsJson: parsed.data.events,
      active: true,
    })
    .returning({
      id: schema.webhookEndpoints.id,
      url: schema.webhookEndpoints.url,
      isInternalSandbox: schema.webhookEndpoints.isInternalSandbox,
      description: schema.webhookEndpoints.description,
      secretPrefix: schema.webhookEndpoints.secretPrefix,
      eventsJson: schema.webhookEndpoints.eventsJson,
      active: schema.webhookEndpoints.active,
      createdAt: schema.webhookEndpoints.createdAt,
    });

  return NextResponse.json(
    { endpoint, signingSecret: wh.secret },
    { status: 201 }
  );
}
