import crypto from "crypto";
import bcrypt from "bcryptjs";

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString("hex")}`;
}

export function generateReference(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `KP-${ts}-${rand}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function hashPayloadCanonical(payload: unknown): string {
  const canonical = JSON.stringify(payload, (_, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      return Object.keys(v)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = (v as Record<string, unknown>)[key];
          return acc;
        }, {});
    }
    return v;
  });
  return sha256Hex(canonical);
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(
  plain: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function generateApiKey(type: "publishable" | "secret"): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const prefixTag = type === "publishable" ? "pk_test_" : "sk_test_";
  const randomPart = crypto.randomBytes(24).toString("hex");
  const rawKey = `${prefixTag}${randomPart}`;
  const keyPrefix = `${prefixTag}${randomPart.slice(0, 8)}...`;
  const keyHash = sha256Hex(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export function generateWebhookSecret(): {
  secret: string;
  prefix: string;
} {
  const rand = crypto.randomBytes(24).toString("hex");
  const secret = `whsec_${rand}`;
  return { secret, prefix: `whsec_${rand.slice(0, 8)}...` };
}

/**
 * Signs a webhook payload using HMAC-SHA256 with timestamp to prevent replay attacks.
 * Header format: t=<unix_seconds>,v1=<hex_hmac>
 */
export function signWebhookPayload(
  payloadString: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000)
): string {
  const signedContent = `${timestampSec}.${payloadString}`;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(signedContent, "utf8")
    .digest("hex");
  return `t=${timestampSec},v1=${signature}`;
}

/**
 * Verifies a webhook signature header using constant-time comparison and replay tolerance.
 */
export function verifyWebhookSignature(params: {
  payloadString: string;
  signatureHeader: string;
  secret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  const tolerance = params.toleranceSeconds ?? 300;
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);

  const parts = params.signatureHeader.split(",");
  const tPart = parts.find((p) => p.startsWith("t="));
  const v1Part = parts.find((p) => p.startsWith("v1="));
  if (!tPart || !v1Part) return false;

  const timestamp = Number.parseInt(tPart.slice(2), 10);
  const providedSig = v1Part.slice(3);
  if (!Number.isFinite(timestamp) || !providedSig) return false;

  if (Math.abs(now - timestamp) > tolerance) return false;

  const expectedSig = crypto
    .createHmac("sha256", params.secret)
    .update(`${timestamp}.${params.payloadString}`, "utf8")
    .digest("hex");

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length) return false;

  return crypto.timingSafeEqual(a, b);
}
