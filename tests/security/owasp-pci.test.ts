import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  signWebhookPayload,
  verifyWebhookSignature,
} from "@/lib/security/crypto";
import { validateWebhookUrlStatic } from "@/lib/security/ssrf";
import { createPaymentSchema } from "@/lib/security/validation";

describe("OWASP & PCI-Style Security Controls", () => {
  it("signs and verifies HMAC-SHA256 webhooks and blocks tampering & replay", () => {
    const secret = "whsec_test_secret_1234567890";
    const payload = JSON.stringify({ id: "evt_1", type: "payment.succeeded" });
    const now = 1700000000;
    const sig = signWebhookPayload(payload, secret, now);

    expect(
      verifyWebhookSignature({
        payloadString: payload,
        signatureHeader: sig,
        secret,
        nowSeconds: now + 30,
      })
    ).toBe(true);

    // Tampered payload fails
    expect(
      verifyWebhookSignature({
        payloadString: payload + " ",
        signatureHeader: sig,
        secret,
        nowSeconds: now + 30,
      })
    ).toBe(false);

    // Replay outside tolerance window fails
    expect(
      verifyWebhookSignature({
        payloadString: payload,
        signatureHeader: sig,
        secret,
        nowSeconds: now + 600,
        toleranceSeconds: 300,
      })
    ).toBe(false);
  });

  it("blocks SSRF webhook URLs (HTTP, localhost, loopback, RFC1918, cloud metadata)", () => {
    const blockedUrls = [
      "http://example.com/webhook",
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://10.0.0.5/hook",
      "https://172.16.0.1/hook",
      "https://192.168.1.10/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://[::1]/hook",
      "https://user:pass@example.com/hook",
    ];
    for (const url of blockedUrls) {
      expect(validateWebhookUrlStatic(url).valid).toBe(false);
    }

    expect(
      validateWebhookUrlStatic("https://webhooks.example.com/korapay").valid
    ).toBe(true);
  });

  it("rejects invalid payment payloads (zero/negative amount, unsupported currency)", () => {
    expect(
      createPaymentSchema.safeParse({
        amountMinor: 0,
        currency: "USD",
        customerEmail: "a@b.com",
      }).success
    ).toBe(false);

    expect(
      createPaymentSchema.safeParse({
        amountMinor: -500,
        currency: "USD",
        customerEmail: "a@b.com",
      }).success
    ).toBe(false);

    expect(
      createPaymentSchema.safeParse({
        amountMinor: 1000,
        currency: "BTC",
        customerEmail: "a@b.com",
      }).success
    ).toBe(false);
  });

  it("enforces PCI-style data minimization: schema has zero PAN or CVV columns", () => {
    const schemaSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/db/schema.ts"),
      "utf8"
    );
    expect(schemaSource).not.toMatch(/text\(["']pan["']\)/i);
    expect(schemaSource).not.toMatch(/text\(["']card_number["']\)/i);
    expect(schemaSource).not.toMatch(/text\(["']cvv["']\)/i);
    expect(schemaSource).not.toMatch(/text\(["']cvc["']\)/i);
  });

  it("configures hardened HTTP security headers in next.config.ts", () => {
    const nextConfigSource = fs.readFileSync(
      path.resolve(process.cwd(), "next.config.ts"),
      "utf8"
    );
    expect(nextConfigSource).toContain("Content-Security-Policy");
    expect(nextConfigSource).toContain("X-Frame-Options");
    expect(nextConfigSource).toContain("X-Content-Type-Options");
    expect(nextConfigSource).toContain("Referrer-Policy");
    expect(nextConfigSource).toContain("Strict-Transport-Security");
  });
});
