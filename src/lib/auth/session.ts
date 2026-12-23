import crypto from "crypto";
import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { generateId, sha256Hex } from "@/lib/security/crypto";

export const SESSION_COOKIE_NAME = "korapay_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type UserRole = "admin" | "merchant" | "developer";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  merchantId: string | null;
}

export async function createUserSession(userId: string): Promise<string> {
  const db = getDb();
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(schema.sessions).values({
    id: generateId("sess"),
    userId,
    tokenHash,
    expiresAt,
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });

  return rawToken;
}

export async function destroyCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    const db = getDb();
    await db
      .delete(schema.sessions)
      .where(eq(schema.sessions.tokenHash, sha256Hex(rawToken)));
  }
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getSessionUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return null;

  const db = getDb();
  const now = new Date();
  const rows = await db
    .select({
      user: schema.users,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(
      and(
        eq(schema.sessions.tokenHash, sha256Hex(rawToken)),
        gt(schema.sessions.expiresAt, now)
      )
    )
    .limit(1);

  if (rows.length === 0) return null;
  const u = rows[0].user;
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role as UserRole,
    merchantId: u.merchantId,
  };
}

/**
 * Authenticates a merchant via Bearer sk_test_... or pk_test_... API key.
 */
export async function authenticateApiKey(
  req: Request,
  requiredType: "secret" | "any" = "secret"
): Promise<{ merchantId: string; keyType: "publishable" | "secret"; keyId: string } | null> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const rawKey = authHeader.slice(7).trim();
  if (!rawKey) return null;

  const db = getDb();
  const rows = await db
    .select()
    .from(schema.apiKeys)
    .where(
      and(
        eq(schema.apiKeys.keyHash, sha256Hex(rawKey)),
        isNull(schema.apiKeys.revokedAt)
      )
    )
    .limit(1);

  if (rows.length === 0) return null;
  const key = rows[0];
  if (requiredType === "secret" && key.keyType !== "secret") return null;

  // Update lastUsedAt asynchronously (non-blocking)
  await db
    .update(schema.apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(schema.apiKeys.id, key.id));

  return {
    merchantId: key.merchantId,
    keyType: key.keyType as "publishable" | "secret",
    keyId: key.id,
  };
}

/**
 * Basic CSRF origin check for browser state-changing requests.
 */
export function verifyCsrfOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // Non-browser clients (curl/API) or same-origin requests without Origin
  const host = req.headers.get("host");
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

export function canPerformFinancialActions(role: UserRole): boolean {
  return role === "admin" || role === "merchant";
}

export function canManageDeveloperSettings(role: UserRole): boolean {
  return role === "admin" || role === "merchant" || role === "developer";
}
