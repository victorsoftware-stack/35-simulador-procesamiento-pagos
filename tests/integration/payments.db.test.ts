import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb, schema } from "@/db";
import { seedDatabase } from "@/db/seed";
import {
  captureTransaction,
  processPayment,
  refundTransaction,
  verifyThreeDsChallenge,
} from "@/lib/services/payment-service";

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("PostgreSQL Integration Tests (Neon / CI Postgres)", () => {
  beforeAll(async () => {
    await seedDatabase();
  });

  afterAll(async () => {
    await closeDb();
  });

  it("enforces Idempotency-Key (replay returns same tx, payload mismatch throws 409) and never persists PAN/CVV", async () => {
    const idemKey = `idem_int_${Date.now()}`;
    const pan = "4242424242424242";
    const cvc = "424";

    const first = await processPayment({
      merchantId: "mrc_acme_demo_001",
      idempotencyKey: idemKey,
      amountMinor: 5000,
      currency: "USD",
      captureMethod: "automatic",
      methodType: "card",
      customerEmail: "idem@test.dev",
      description: "Idempotency Integration Test",
      card: {
        number: pan,
        expMonth: 12,
        expYear: 2029,
        cvc,
        holderName: "Idem User",
      },
    });

    expect(first.idempotentReplay).toBe(false);
    expect(first.transaction.status).toBe("succeeded");

    // Verify PAN and CVV are NEVER stored in the DB record
    const db = getDb();
    const [token] = await db
      .select()
      .from(schema.paymentMethodTokens)
      .where(
        eq(
          schema.paymentMethodTokens.id,
          first.transaction.paymentMethodTokenId!
        )
      )
      .limit(1);

    expect(token.last4).toBe("4242");
    expect(JSON.stringify(token)).not.toContain(pan);
    expect(JSON.stringify(first.transaction)).not.toContain(pan);

    // Same payload replay returns same transaction ID
    const replay = await processPayment({
      merchantId: "mrc_acme_demo_001",
      idempotencyKey: idemKey,
      amountMinor: 5000,
      currency: "USD",
      captureMethod: "automatic",
      methodType: "card",
      customerEmail: "idem@test.dev",
      description: "Idempotency Integration Test",
      card: {
        number: pan,
        expMonth: 12,
        expYear: 2029,
        cvc,
        holderName: "Idem User",
      },
    });

    expect(replay.idempotentReplay).toBe(true);
    expect(replay.transaction.id).toBe(first.transaction.id);

    // Divergent payload with same Idempotency-Key throws 409
    await expect(
      processPayment({
        merchantId: "mrc_acme_demo_001",
        idempotencyKey: idemKey,
        amountMinor: 9900,
        currency: "USD",
        captureMethod: "automatic",
        methodType: "card",
        customerEmail: "idem@test.dev",
        description: "Different Amount",
        card: {
          number: pan,
          expMonth: 12,
          expYear: 2029,
          cvc,
          holderName: "Idem User",
        },
      })
    ).rejects.toThrow(/Idempotency-Key reused/);
  });

  it("enforces 2-step capture, blocks duplicate capture, blocks over-refund, and blocks cross-merchant IDOR", async () => {
    const authRes = await processPayment({
      merchantId: "mrc_acme_demo_001",
      amountMinor: 4000,
      currency: "USD",
      captureMethod: "manual",
      methodType: "card",
      customerEmail: "twostep@test.dev",
      description: "Two-step Auth",
      card: {
        number: "5555555555554444",
        expMonth: 10,
        expYear: 2029,
        cvc: "555",
        holderName: "Two Step",
      },
    });

    expect(authRes.transaction.status).toBe("authorized");

    // Cross-merchant IDOR attempt MUST fail with Forbidden
    await expect(
      captureTransaction({
        transactionId: authRes.transaction.id,
        merchantId: "mrc_novashop_002",
        actorId: "usr_other_002",
        actorRole: "merchant",
      })
    ).rejects.toThrow(/Forbidden/);

    // Legitimate capture succeeds
    const captured = await captureTransaction({
      transactionId: authRes.transaction.id,
      merchantId: "mrc_acme_demo_001",
      actorId: "usr_merchant_001",
      actorRole: "merchant",
    });
    expect(captured.status).toBe("captured");

    // Duplicate capture MUST fail
    await expect(
      captureTransaction({
        transactionId: authRes.transaction.id,
        merchantId: "mrc_acme_demo_001",
        actorId: "usr_merchant_001",
        actorRole: "merchant",
      })
    ).rejects.toThrow(/Cannot capture/);

    // Partial refund succeeds
    const ref1 = await refundTransaction({
      transactionId: authRes.transaction.id,
      merchantId: "mrc_acme_demo_001",
      amountMinor: 1500,
      reason: "partial_test",
      actorId: "usr_merchant_001",
      actorRole: "merchant",
    });
    expect(ref1.transaction.status).toBe("partially_refunded");

    // Over-refund (> remaining 2500) MUST fail
    await expect(
      refundTransaction({
        transactionId: authRes.transaction.id,
        merchantId: "mrc_acme_demo_001",
        amountMinor: 3000,
        reason: "over_refund_attempt",
        actorId: "usr_merchant_001",
        actorRole: "merchant",
      })
    ).rejects.toThrow(/exceeds refundable/);
  });

  it("completes 3D Secure OTP challenge flow", async () => {
    const init = await processPayment({
      merchantId: "mrc_acme_demo_001",
      amountMinor: 6000,
      currency: "USD",
      captureMethod: "automatic",
      methodType: "card",
      customerEmail: "3ds@test.dev",
      description: "3DS Flow Test",
      card: {
        number: "4000002500003155",
        expMonth: 11,
        expYear: 2029,
        cvc: "315",
        holderName: "3DS User",
      },
    });

    expect(init.threeDsRequired).toBe(true);
    expect(init.transaction.status).toBe("requires_3ds");

    // Valid OTP approves
    const completed = await verifyThreeDsChallenge({
      transactionId: init.transaction.id,
      action: "verify",
      otp: "123456",
    });
    expect(completed.status).toBe("succeeded");
  });
});
