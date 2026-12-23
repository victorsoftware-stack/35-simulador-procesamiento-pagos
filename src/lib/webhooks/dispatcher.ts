import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import {
  generateId,
  signWebhookPayload,
  verifyWebhookSignature,
} from "@/lib/security/crypto";
import { validateWebhookUrlWithDns } from "@/lib/security/ssrf";

export async function emitWebhookEvent(params: {
  merchantId: string;
  transactionId?: string | null;
  eventType: string;
  data: Record<string, unknown>;
}): Promise<void> {
  const db = getDb();
  const endpoints = await db
    .select()
    .from(schema.webhookEndpoints)
    .where(
      and(
        eq(schema.webhookEndpoints.merchantId, params.merchantId),
        eq(schema.webhookEndpoints.active, true)
      )
    );

  if (endpoints.length === 0) return;

  const eventPayload = {
    id: generateId("evt"),
    type: params.eventType,
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    data: params.data,
  };

  for (const ep of endpoints) {
    const subscribed = ep.eventsJson ?? ["*"];
    if (!subscribed.includes("*") && !subscribed.includes(params.eventType)) {
      continue;
    }

    const payloadString = JSON.stringify(eventPayload);
    const signatureHeader = signWebhookPayload(payloadString, ep.signingSecret);
    const deliveryId = generateId("whd");

    await db.insert(schema.webhookDeliveries).values({
      id: deliveryId,
      webhookEndpointId: ep.id,
      merchantId: params.merchantId,
      transactionId: params.transactionId ?? null,
      eventType: params.eventType,
      payloadJson: eventPayload,
      signatureHeader,
      status: "pending",
      attempts: 0,
    });

    await attemptWebhookDelivery(deliveryId);
  }
}

export async function attemptWebhookDelivery(
  deliveryId: string
): Promise<{ status: "delivered" | "failed"; httpStatus: number | null; responseBody: string }> {
  const db = getDb();
  const rows = await db
    .select({
      delivery: schema.webhookDeliveries,
      endpoint: schema.webhookEndpoints,
    })
    .from(schema.webhookDeliveries)
    .innerJoin(
      schema.webhookEndpoints,
      eq(schema.webhookDeliveries.webhookEndpointId, schema.webhookEndpoints.id)
    )
    .where(eq(schema.webhookDeliveries.id, deliveryId))
    .limit(1);

  if (rows.length === 0) {
    throw new Error("Webhook delivery not found");
  }

  const { delivery, endpoint } = rows[0];
  const payloadString = JSON.stringify(delivery.payloadJson);
  const signatureHeader = signWebhookPayload(
    payloadString,
    endpoint.signingSecret
  );
  const nextAttempts = delivery.attempts + 1;

  // Internal Sandbox Receiver: verifies HMAC-SHA256 and logs directly to inbox without SSRF risk
  if (endpoint.isInternalSandbox) {
    const valid = verifyWebhookSignature({
      payloadString,
      signatureHeader,
      secret: endpoint.signingSecret,
    });

    await db.insert(schema.sandboxWebhookInbox).values({
      id: generateId("whi"),
      merchantId: endpoint.merchantId,
      eventType: delivery.eventType,
      signatureHeader,
      signatureValid: valid,
      payloadJson: delivery.payloadJson,
    });

    const responseBody = JSON.stringify({
      received: true,
      sandbox: true,
      signatureValid: valid,
    });

    await db
      .update(schema.webhookDeliveries)
      .set({
        signatureHeader,
        status: "delivered",
        httpStatus: 200,
        responseBody,
        attempts: nextAttempts,
        lastAttemptAt: new Date(),
      })
      .where(eq(schema.webhookDeliveries.id, deliveryId));

    return { status: "delivered", httpStatus: 200, responseBody };
  }

  // External URL: strict Anti-SSRF validation before any outbound request
  const ssrf = await validateWebhookUrlWithDns(endpoint.url);
  if (!ssrf.valid) {
    const responseBody = `SSRF Protection Blocked: ${ssrf.reason}`;
    await db
      .update(schema.webhookDeliveries)
      .set({
        signatureHeader,
        status: "failed",
        httpStatus: 0,
        responseBody,
        attempts: nextAttempts,
        lastAttemptAt: new Date(),
      })
      .where(eq(schema.webhookDeliveries.id, deliveryId));
    return { status: "failed", httpStatus: 0, responseBody };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-KoraPay-Signature": signatureHeader,
        "X-KoraPay-Event": delivery.eventType,
        "User-Agent": "KoraPay-Sandbox-Webhooks/1.0",
      },
      body: payloadString,
      signal: controller.signal,
      redirect: "error",
    });
    clearTimeout(timeout);

    const text = (await res.text()).slice(0, 500);
    const delivered = res.status >= 200 && res.status < 300;
    await db
      .update(schema.webhookDeliveries)
      .set({
        signatureHeader,
        status: delivered ? "delivered" : "failed",
        httpStatus: res.status,
        responseBody: text || res.statusText,
        attempts: nextAttempts,
        lastAttemptAt: new Date(),
      })
      .where(eq(schema.webhookDeliveries.id, deliveryId));

    return {
      status: delivered ? "delivered" : "failed",
      httpStatus: res.status,
      responseBody: text,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network delivery error";
    await db
      .update(schema.webhookDeliveries)
      .set({
        signatureHeader,
        status: "failed",
        httpStatus: 0,
        responseBody: msg.slice(0, 300),
        attempts: nextAttempts,
        lastAttemptAt: new Date(),
      })
      .where(eq(schema.webhookDeliveries.id, deliveryId));
    return { status: "failed", httpStatus: 0, responseBody: msg };
  }
}
