import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import {
  canManageDeveloperSettings,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { attemptWebhookDelivery } from "@/lib/webhooks/dispatcher";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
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

  const db = getDb();
  const rows = await db
    .select({ id: schema.webhookDeliveries.id })
    .from(schema.webhookDeliveries)
    .where(
      and(
        eq(schema.webhookDeliveries.id, id),
        eq(schema.webhookDeliveries.merchantId, user.merchantId)
      )
    )
    .limit(1);

  if (rows.length === 0) {
    return NextResponse.json({ error: "Webhook delivery not found" }, { status: 404 });
  }

  const result = await attemptWebhookDelivery(id);
  return NextResponse.json({ deliveryId: id, ...result });
}
