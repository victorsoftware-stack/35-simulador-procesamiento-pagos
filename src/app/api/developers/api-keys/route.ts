import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import {
  canManageDeveloperSettings,
  getSessionUser,
  verifyCsrfOrigin,
} from "@/lib/auth/session";
import { createApiKeySchema } from "@/lib/security/validation";
import { generateApiKey, generateId } from "@/lib/security/crypto";

export async function GET() {
  const user = await getSessionUser();
  if (!user || !user.merchantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!canManageDeveloperSettings(user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const db = getDb();
  const keys = await db
    .select({
      id: schema.apiKeys.id,
      name: schema.apiKeys.name,
      keyType: schema.apiKeys.keyType,
      keyPrefix: schema.apiKeys.keyPrefix,
      revokedAt: schema.apiKeys.revokedAt,
      lastUsedAt: schema.apiKeys.lastUsedAt,
      createdAt: schema.apiKeys.createdAt,
    })
    .from(schema.apiKeys)
    .where(eq(schema.apiKeys.merchantId, user.merchantId))
    .orderBy(desc(schema.apiKeys.createdAt));

  return NextResponse.json({ keys });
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

  const parsed = createApiKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const generated = generateApiKey(parsed.data.keyType);
  const db = getDb();
  const [created] = await db
    .insert(schema.apiKeys)
    .values({
      id: generateId("key"),
      merchantId: user.merchantId,
      name: parsed.data.name,
      keyType: parsed.data.keyType,
      keyPrefix: generated.keyPrefix,
      keyHash: generated.keyHash,
    })
    .returning({
      id: schema.apiKeys.id,
      name: schema.apiKeys.name,
      keyType: schema.apiKeys.keyType,
      keyPrefix: schema.apiKeys.keyPrefix,
      createdAt: schema.apiKeys.createdAt,
    });

  // Raw secret returned ONLY ONCE at creation time
  return NextResponse.json(
    {
      key: created,
      rawKey: generated.rawKey,
    },
    { status: 201 }
  );
}
