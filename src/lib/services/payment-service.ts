import { and, count, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { NetworkTraceStep } from "@/db/schema";
import {
  detectCardBrand,
  extractLast4,
  isCardExpired,
  isValidLuhn,
} from "@/lib/payment-engine/luhn";
import {
  buildCaptureLedgerEntries,
  buildRefundLedgerEntries,
  buildSettlementLedgerEntries,
  calculateGatewayFee,
  type SupportedCurrency,
} from "@/lib/payment-engine/ledger";
import {
  buildNetworkTrace,
  evaluateRisk,
} from "@/lib/payment-engine/risk-and-trace";
import {
  assertTransition,
  isCapturableStatus,
  isRefundableStatus,
  isVoidableStatus,
  type TransactionStatus,
} from "@/lib/payment-engine/state-machine";
import {
  resolveScenarioFromInput,
  SANDBOX_3DS_VALID_OTP,
  type TestScenario,
} from "@/lib/payment-engine/test-cards";
import {
  generateId,
  generateReference,
  hashPayloadCanonical,
  sha256Hex,
} from "@/lib/security/crypto";
import { emitWebhookEvent } from "@/lib/webhooks/dispatcher";

export class PaymentError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = "PAYMENT_ERROR") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface CreatePaymentParams {
  merchantId: string;
  paymentLinkId?: string | null;
  idempotencyKey?: string | null;
  amountMinor: number;
  currency: SupportedCurrency;
  captureMethod: "automatic" | "manual";
  methodType: "card" | "pse" | "qr_wallet";
  customerEmail: string;
  description: string;
  explicitScenario?: TestScenario;
  card?: {
    number: string;
    expMonth: number;
    expYear: number;
    cvc: string;
    holderName: string;
  };
  pse?: {
    bankName: string;
    accountType: "savings" | "checking";
    holderName: string;
  };
  qrWallet?: {
    walletProvider: string;
    holderName: string;
  };
  metadata?: Record<string, string>;
  actorType?: "customer" | "api" | "merchant";
  actorId?: string | null;
}

/**
 * Creates and processes a simulated payment inside an atomic SQL transaction.
 * Guarantees idempotency, PCI-style card minimization (never persists PAN/CVV),
 * deterministic antifraud/3DS evaluation, and balanced double-entry ledger writes.
 */
export async function processPayment(params: CreatePaymentParams) {
  const db = getDb();

  // Compute canonical payload hash EXCLUDING raw PAN/CVV
  const safePayloadForHash = {
    merchantId: params.merchantId,
    amountMinor: params.amountMinor,
    currency: params.currency,
    captureMethod: params.captureMethod,
    methodType: params.methodType,
    customerEmail: params.customerEmail,
    description: params.description,
    last4: params.card ? extractLast4(params.card.number) : undefined,
  };
  const payloadHash = hashPayloadCanonical(safePayloadForHash);

  // 1. Idempotency check
  if (params.idempotencyKey) {
    const existing = await db
      .select()
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.merchantId, params.merchantId),
          eq(schema.transactions.idempotencyKey, params.idempotencyKey)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      const tx = existing[0];
      if (tx.idempotencyPayloadHash !== payloadHash) {
        throw new PaymentError(
          "Idempotency-Key reused with a different request payload",
          409,
          "IDEMPOTENCY_CONFLICT"
        );
      }
      return { transaction: tx, idempotentReplay: true, threeDsRequired: tx.status === "requires_3ds" };
    }
  }

  // 2. Validate payment method in memory (NEVER store PAN or CVV)
  let brand = "pse";
  let last4 = "0000";
  let expMonth: number | null = null;
  let expYear: number | null = null;
  let holderName = "Sandbox Customer";
  let bankName: string | null = null;

  if (params.methodType === "card") {
    if (!params.card) {
      throw new PaymentError("Card details are required", 400, "MISSING_CARD");
    }
    if (!isValidLuhn(params.card.number)) {
      throw new PaymentError(
        "Card number failed Luhn checksum validation",
        400,
        "INVALID_CARD_LUHN"
      );
    }
    if (isCardExpired(params.card.expMonth, params.card.expYear)) {
      throw new PaymentError("Card expiration date is in the past", 400, "CARD_EXPIRED");
    }
    brand = detectCardBrand(params.card.number);
    last4 = extractLast4(params.card.number);
    expMonth = params.card.expMonth;
    expYear = params.card.expYear;
    holderName = params.card.holderName;
  } else if (params.methodType === "pse") {
    brand = "pse";
    last4 = "PSE1";
    holderName = params.pse?.holderName ?? "PSE Customer";
    bankName = params.pse?.bankName ?? "Banco Sandbox Colombia";
  } else {
    brand = "qr_wallet";
    last4 = "QR01";
    holderName = params.qrWallet?.holderName ?? "Wallet User";
    bankName = params.qrWallet?.walletProvider ?? "KoraWallet QR";
  }

  const scenario = resolveScenarioFromInput({
    pan: params.card?.number,
    amountMinor: params.amountMinor,
    explicitScenario: params.explicitScenario,
    methodType: params.methodType,
  });

  // 3. Atomic SQL transaction
  const result = await db.transaction(async (tx) => {
    const merchantRows = await tx
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.id, params.merchantId))
      .limit(1);

    if (merchantRows.length === 0) {
      throw new PaymentError("Merchant not found", 404, "MERCHANT_NOT_FOUND");
    }
    const merchant = merchantRows[0];

    // Count recent failed/declined attempts in the last hour for velocity check
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const failedStats = await tx
      .select({ total: count() })
      .from(schema.transactions)
      .where(
        and(
          eq(schema.transactions.merchantId, merchant.id),
          gte(schema.transactions.createdAt, oneHourAgo),
          sql`${schema.transactions.status} IN ('declined', 'failed')`
        )
      );
    const recentFailedCount = Number(failedStats[0]?.total ?? 0);

    // Evaluate antifraud risk
    const risk = evaluateRisk({
      amountMinor: params.amountMinor,
      currency: params.currency,
      maxTxAmountMinor: merchant.maxTxAmountMinor,
      recentFailedCount,
      velocityLimitPerHour: merchant.velocityLimitPerHour,
      scenario,
      customerEmail: params.customerEmail,
    });

    const networkTrace = buildNetworkTrace({
      methodType: params.methodType,
      brand,
      risk,
      scenario,
      captureMethod: params.captureMethod,
    });

    // Save tokenized payment method (ONLY safe metadata, zero PAN/CVV)
    const tokenId = generateId("pm");
    await tx.insert(schema.paymentMethodTokens).values({
      id: tokenId,
      merchantId: merchant.id,
      type: params.methodType,
      brand,
      last4,
      expMonth,
      expYear,
      holderName,
      bankName,
    });

    // Determine transaction status
    let finalStatus: TransactionStatus;
    let declineCode: string | null = null;
    let declineReason: string | null = null;
    let capturedAmountMinor = 0;
    let feeMinor = 0;
    let netAmountMinor = 0;

    if (risk.action === "block") {
      finalStatus = "declined";
      declineCode = "fraud_suspected";
      declineReason = `Blocked by KoraPay Antifraud Engine (Risk score ${risk.score}/100)`;
    } else if (risk.action === "challenge_3ds") {
      finalStatus = "requires_3ds";
    } else if (scenario === "approve") {
      if (params.captureMethod === "automatic") {
        finalStatus = "succeeded";
        const fees = calculateGatewayFee({
          amountMinor: params.amountMinor,
          currency: params.currency,
          feePercentBps: merchant.feePercentBps,
          feeFixedMinor: merchant.feeFixedMinor,
        });
        capturedAmountMinor = params.amountMinor;
        feeMinor = fees.feeMinor;
        netAmountMinor = fees.netMinor;
      } else {
        finalStatus = "authorized";
      }
    } else if (scenario === "issuer_timeout") {
      finalStatus = "failed";
      declineCode = "issuer_timeout";
      declineReason = "Issuer bank did not respond in time (ISO 91)";
    } else {
      finalStatus = "declined";
      const declineMap: Record<string, { code: string; reason: string }> = {
        insufficient_funds: {
          code: "insufficient_funds",
          reason: "Insufficient funds in issuing account (ISO 51)",
        },
        expired_card: {
          code: "expired_card",
          reason: "Card reported expired by issuing bank (ISO 54)",
        },
        invalid_cvc: {
          code: "invalid_cvc",
          reason: "Security code (CVC/CVV) verification failed (ISO 82)",
        },
        do_not_honor: {
          code: "do_not_honor",
          reason: "Issuing bank declined transaction (ISO 05)",
        },
      };
      const info = declineMap[scenario] ?? declineMap.do_not_honor;
      declineCode = info.code;
      declineReason = info.reason;
    }

    const txId = generateId("tx");
    const reference = generateReference();

    const [createdTx] = await tx
      .insert(schema.transactions)
      .values({
        id: txId,
        reference,
        merchantId: merchant.id,
        paymentLinkId: params.paymentLinkId ?? null,
        paymentMethodTokenId: tokenId,
        idempotencyKey: params.idempotencyKey ?? null,
        idempotencyPayloadHash: params.idempotencyKey ? payloadHash : null,
        amountMinor: params.amountMinor,
        capturedAmountMinor,
        refundedAmountMinor: 0,
        feeMinor,
        netAmountMinor,
        currency: params.currency,
        captureMethod: params.captureMethod,
        status: finalStatus,
        declineCode,
        declineReason,
        riskScore: risk.score,
        riskFlagsJson: risk.flags,
        networkTraceJson: networkTrace,
        customerEmail: params.customerEmail,
        description: params.description,
        metadataJson: params.metadata ?? {},
      })
      .returning();

    // Record initial audit events
    await tx.insert(schema.transactionEvents).values([
      {
        id: generateId("evt"),
        transactionId: txId,
        fromStatus: null,
        toStatus: "created",
        actorType: params.actorType ?? "customer",
        actorId: params.actorId ?? null,
        note: `Payment initialized (${params.methodType.toUpperCase()} •••• ${last4})`,
      },
      {
        id: generateId("evt"),
        transactionId: txId,
        fromStatus: "created",
        toStatus: finalStatus,
        actorType: "system",
        actorId: null,
        note:
          declineReason ??
          (finalStatus === "requires_3ds"
            ? "3D Secure OTP challenge initiated"
            : finalStatus === "authorized"
              ? "Funds authorized, awaiting merchant capture"
              : "Payment approved and captured automatically"),
      },
    ]);

    // If 3DS required, create challenge record (expected OTP hashed)
    if (finalStatus === "requires_3ds") {
      await tx.insert(schema.threeDsChallenges).values({
        id: generateId("3ds"),
        transactionId: txId,
        status: "pending",
        expectedOtpHash: sha256Hex(SANDBOX_3DS_VALID_OTP),
        attempts: 0,
        maxAttempts: 3,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });
    }

    // If auto-captured, write double-entry ledger & update merchant pending balance
    if (finalStatus === "succeeded") {
      const ledgerDrafts = buildCaptureLedgerEntries(reference, {
        grossMinor: params.amountMinor,
        feeMinor,
        netMinor: netAmountMinor,
      });

      await tx.insert(schema.ledgerEntries).values(
        ledgerDrafts.map((d) => ({
          id: generateId("ldg"),
          merchantId: merchant.id,
          transactionId: txId,
          entryType: d.entryType,
          account: d.account,
          direction: d.direction,
          amountMinor: d.amountMinor,
          currency: params.currency,
          description: d.description,
        }))
      );

      await tx
        .update(schema.merchants)
        .set({
          pendingBalanceMinor: sql`${schema.merchants.pendingBalanceMinor} + ${netAmountMinor}`,
          updatedAt: new Date(),
        })
        .where(eq(schema.merchants.id, merchant.id));
    }

    // If payment link is single-use and succeeded/authorized, deactivate it
    if (
      params.paymentLinkId &&
      (finalStatus === "succeeded" || finalStatus === "authorized")
    ) {
      await tx
        .update(schema.paymentLinks)
        .set({ active: false })
        .where(
          and(
            eq(schema.paymentLinks.id, params.paymentLinkId),
            eq(schema.paymentLinks.reusable, false)
          )
        );
    }

    return createdTx;
  });

  // Fire webhook outside SQL transaction
  await emitWebhookEvent({
    merchantId: result.merchantId,
    transactionId: result.id,
    eventType: `payment.${result.status}`,
    data: {
      transactionId: result.id,
      reference: result.reference,
      status: result.status,
      amountMinor: result.amountMinor,
      currency: result.currency,
      feeMinor: result.feeMinor,
      netAmountMinor: result.netAmountMinor,
      riskScore: result.riskScore,
      declineCode: result.declineCode,
    },
  });

  return {
    transaction: result,
    idempotentReplay: false,
    threeDsRequired: result.status === "requires_3ds",
  };
}

/**
 * Completes or cancels a pending 3D Secure OTP challenge.
 */
export async function verifyThreeDsChallenge(params: {
  transactionId: string;
  action: "verify" | "cancel";
  otp?: string;
}) {
  const db = getDb();

  const updatedTx = await db.transaction(async (tx) => {
    const txRows = await tx
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, params.transactionId))
      .limit(1);

    if (txRows.length === 0) {
      throw new PaymentError("Transaction not found", 404, "TX_NOT_FOUND");
    }
    const currentTx = txRows[0];

    if (currentTx.status !== "requires_3ds") {
      throw new PaymentError(
        `Transaction is not awaiting 3DS (current status: ${currentTx.status})`,
        409,
        "INVALID_3DS_STATE"
      );
    }

    const challengeRows = await tx
      .select()
      .from(schema.threeDsChallenges)
      .where(eq(schema.threeDsChallenges.transactionId, currentTx.id))
      .limit(1);

    if (challengeRows.length === 0) {
      throw new PaymentError("3DS challenge not found", 404, "CHALLENGE_NOT_FOUND");
    }
    const challenge = challengeRows[0];

    const trace: NetworkTraceStep[] = [...(currentTx.networkTraceJson ?? [])];

    // Check expiration
    if (challenge.expiresAt < new Date()) {
      assertTransition("requires_3ds", "failed");
      await tx
        .update(schema.threeDsChallenges)
        .set({ status: "expired", completedAt: new Date() })
        .where(eq(schema.threeDsChallenges.id, challenge.id));

      trace.push({
        hop: "7. 3DS ACS Verification",
        actor: "issuer",
        status: "error",
        latencyMs: 45,
        code: "3DS_EXPIRED",
        detail: "3DS OTP challenge expired",
        timestamp: new Date().toISOString(),
      });

      const [res] = await tx
        .update(schema.transactions)
        .set({
          status: "failed",
          declineCode: "3ds_expired",
          declineReason: "3D Secure authentication timed out",
          networkTraceJson: trace,
          updatedAt: new Date(),
        })
        .where(eq(schema.transactions.id, currentTx.id))
        .returning();

      await tx.insert(schema.transactionEvents).values({
        id: generateId("evt"),
        transactionId: currentTx.id,
        fromStatus: "requires_3ds",
        toStatus: "failed",
        actorType: "system",
        note: "3DS challenge expired",
      });
      return res;
    }

    if (params.action === "cancel") {
      assertTransition("requires_3ds", "declined");
      await tx
        .update(schema.threeDsChallenges)
        .set({ status: "cancelled", completedAt: new Date() })
        .where(eq(schema.threeDsChallenges.id, challenge.id));

      trace.push({
        hop: "7. 3DS ACS Verification",
        actor: "client",
        status: "error",
        latencyMs: 30,
        code: "3DS_CANCELLED",
        detail: "Cardholder cancelled 3D Secure verification",
        timestamp: new Date().toISOString(),
      });

      const [res] = await tx
        .update(schema.transactions)
        .set({
          status: "declined",
          declineCode: "3ds_cancelled",
          declineReason: "Cardholder cancelled 3D Secure authentication",
          networkTraceJson: trace,
          updatedAt: new Date(),
        })
        .where(eq(schema.transactions.id, currentTx.id))
        .returning();

      await tx.insert(schema.transactionEvents).values({
        id: generateId("evt"),
        transactionId: currentTx.id,
        fromStatus: "requires_3ds",
        toStatus: "declined",
        actorType: "customer",
        note: "3DS verification cancelled by customer",
      });
      return res;
    }

    const otpValid =
      typeof params.otp === "string" &&
      sha256Hex(params.otp.trim()) === challenge.expectedOtpHash;

    if (!otpValid) {
      const nextAttempts = challenge.attempts + 1;
      const exhausted = nextAttempts >= challenge.maxAttempts || params.otp === "000000";

      await tx
        .update(schema.threeDsChallenges)
        .set({
          attempts: nextAttempts,
          status: exhausted ? "failed" : "pending",
          completedAt: exhausted ? new Date() : null,
        })
        .where(eq(schema.threeDsChallenges.id, challenge.id));

      if (!exhausted) {
        throw new PaymentError(
          `Invalid OTP code (${challenge.maxAttempts - nextAttempts} attempts remaining). Sandbox valid OTP: 123456`,
          400,
          "INVALID_OTP"
        );
      }

      assertTransition("requires_3ds", "declined");
      trace.push({
        hop: "7. 3DS ACS Verification",
        actor: "issuer",
        status: "error",
        latencyMs: 82,
        code: "3DS_AUTH_FAILED",
        detail: "3D Secure OTP authentication failed (CAVV rejected)",
        timestamp: new Date().toISOString(),
      });

      const [res] = await tx
        .update(schema.transactions)
        .set({
          status: "declined",
          declineCode: "3ds_failed",
          declineReason: "3D Secure authentication failed",
          networkTraceJson: trace,
          updatedAt: new Date(),
        })
        .where(eq(schema.transactions.id, currentTx.id))
        .returning();

      await tx.insert(schema.transactionEvents).values({
        id: generateId("evt"),
        transactionId: currentTx.id,
        fromStatus: "requires_3ds",
        toStatus: "declined",
        actorType: "system",
        note: "3DS authentication failed",
      });
      return res;
    }

    // OTP valid -> approve (auto-capture or authorize)
    const merchantRows = await tx
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.id, currentTx.merchantId))
      .limit(1);
    const merchant = merchantRows[0];

    const targetStatus: TransactionStatus =
      currentTx.captureMethod === "automatic" ? "succeeded" : "authorized";
    assertTransition("requires_3ds", targetStatus);

    await tx
      .update(schema.threeDsChallenges)
      .set({
        status: "authenticated",
        attempts: challenge.attempts + 1,
        completedAt: new Date(),
      })
      .where(eq(schema.threeDsChallenges.id, challenge.id));

    trace.push({
      hop: "7. 3DS ACS Authenticated",
      actor: "issuer",
      status: "ok",
      latencyMs: 76,
      code: "3DS_CAVV_OK",
      detail: `OTP verified (ECI 05). Transaction ${targetStatus === "succeeded" ? "captured" : "authorized"}.`,
      timestamp: new Date().toISOString(),
    });

    let capturedAmountMinor = 0;
    let feeMinor = 0;
    let netAmountMinor = 0;

    if (targetStatus === "succeeded") {
      const fees = calculateGatewayFee({
        amountMinor: currentTx.amountMinor,
        currency: currentTx.currency as SupportedCurrency,
        feePercentBps: merchant.feePercentBps,
        feeFixedMinor: merchant.feeFixedMinor,
      });
      capturedAmountMinor = currentTx.amountMinor;
      feeMinor = fees.feeMinor;
      netAmountMinor = fees.netMinor;

      const ledgerDrafts = buildCaptureLedgerEntries(currentTx.reference, fees);
      await tx.insert(schema.ledgerEntries).values(
        ledgerDrafts.map((d) => ({
          id: generateId("ldg"),
          merchantId: merchant.id,
          transactionId: currentTx.id,
          entryType: d.entryType,
          account: d.account,
          direction: d.direction,
          amountMinor: d.amountMinor,
          currency: currentTx.currency,
          description: d.description,
        }))
      );

      await tx
        .update(schema.merchants)
        .set({
          pendingBalanceMinor: sql`${schema.merchants.pendingBalanceMinor} + ${netAmountMinor}`,
          updatedAt: new Date(),
        })
        .where(eq(schema.merchants.id, merchant.id));
    }

    const [res] = await tx
      .update(schema.transactions)
      .set({
        status: targetStatus,
        capturedAmountMinor,
        feeMinor,
        netAmountMinor,
        networkTraceJson: trace,
        updatedAt: new Date(),
      })
      .where(eq(schema.transactions.id, currentTx.id))
      .returning();

    await tx.insert(schema.transactionEvents).values({
      id: generateId("evt"),
      transactionId: currentTx.id,
      fromStatus: "requires_3ds",
      toStatus: targetStatus,
      actorType: "customer",
      note: "3D Secure OTP authenticated successfully",
    });

    return res;
  });

  await emitWebhookEvent({
    merchantId: updatedTx.merchantId,
    transactionId: updatedTx.id,
    eventType: `payment.${updatedTx.status}`,
    data: {
      transactionId: updatedTx.id,
      reference: updatedTx.reference,
      status: updatedTx.status,
      amountMinor: updatedTx.amountMinor,
      currency: updatedTx.currency,
      declineCode: updatedTx.declineCode,
    },
  });

  return updatedTx;
}

/**
 * Captures a previously authorized payment atomically.
 */
export async function captureTransaction(params: {
  transactionId: string;
  merchantId?: string; // undefined when admin
  actorId: string;
  actorRole: "admin" | "merchant";
}) {
  const db = getDb();

  const updatedTx = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, params.transactionId))
      .limit(1);

    if (rows.length === 0) {
      throw new PaymentError("Transaction not found", 404, "TX_NOT_FOUND");
    }
    const current = rows[0];

    if (params.actorRole !== "admin" && current.merchantId !== params.merchantId) {
      throw new PaymentError("Forbidden", 403, "FORBIDDEN");
    }

    if (!isCapturableStatus(current.status as TransactionStatus)) {
      throw new PaymentError(
        `Cannot capture transaction in status '${current.status}'`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }
    assertTransition(current.status as TransactionStatus, "captured");

    const merchantRows = await tx
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.id, current.merchantId))
      .limit(1);
    const merchant = merchantRows[0];

    const fees = calculateGatewayFee({
      amountMinor: current.amountMinor,
      currency: current.currency as SupportedCurrency,
      feePercentBps: merchant.feePercentBps,
      feeFixedMinor: merchant.feeFixedMinor,
    });

    const [updated] = await tx
      .update(schema.transactions)
      .set({
        status: "captured",
        capturedAmountMinor: current.amountMinor,
        feeMinor: fees.feeMinor,
        netAmountMinor: fees.netMinor,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.transactions.id, current.id),
          eq(schema.transactions.status, "authorized")
        )
      )
      .returning();

    if (!updated) {
      throw new PaymentError("Concurrent capture conflict", 409, "CONFLICT");
    }

    const ledgerDrafts = buildCaptureLedgerEntries(current.reference, fees);
    await tx.insert(schema.ledgerEntries).values(
      ledgerDrafts.map((d) => ({
        id: generateId("ldg"),
        merchantId: merchant.id,
        transactionId: current.id,
        entryType: d.entryType,
        account: d.account,
        direction: d.direction,
        amountMinor: d.amountMinor,
        currency: current.currency,
        description: d.description,
      }))
    );

    await tx
      .update(schema.merchants)
      .set({
        pendingBalanceMinor: sql`${schema.merchants.pendingBalanceMinor} + ${fees.netMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(schema.merchants.id, merchant.id));

    await tx.insert(schema.transactionEvents).values({
      id: generateId("evt"),
      transactionId: current.id,
      fromStatus: "authorized",
      toStatus: "captured",
      actorType: params.actorRole,
      actorId: params.actorId,
      note: `Captured full amount (${current.amountMinor} minor units)`,
    });

    return updated;
  });

  await emitWebhookEvent({
    merchantId: updatedTx.merchantId,
    transactionId: updatedTx.id,
    eventType: "payment.captured",
    data: {
      transactionId: updatedTx.id,
      reference: updatedTx.reference,
      status: updatedTx.status,
      capturedAmountMinor: updatedTx.capturedAmountMinor,
      feeMinor: updatedTx.feeMinor,
      netAmountMinor: updatedTx.netAmountMinor,
      currency: updatedTx.currency,
    },
  });

  return updatedTx;
}

/**
 * Voids an authorized (uncaptured) transaction.
 */
export async function voidTransaction(params: {
  transactionId: string;
  merchantId?: string;
  actorId: string;
  actorRole: "admin" | "merchant";
}) {
  const db = getDb();

  const updatedTx = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, params.transactionId))
      .limit(1);

    if (rows.length === 0) {
      throw new PaymentError("Transaction not found", 404, "TX_NOT_FOUND");
    }
    const current = rows[0];

    if (params.actorRole !== "admin" && current.merchantId !== params.merchantId) {
      throw new PaymentError("Forbidden", 403, "FORBIDDEN");
    }

    if (!isVoidableStatus(current.status as TransactionStatus)) {
      throw new PaymentError(
        `Cannot void transaction in status '${current.status}'`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }
    assertTransition(current.status as TransactionStatus, "voided");

    const [updated] = await tx
      .update(schema.transactions)
      .set({ status: "voided", updatedAt: new Date() })
      .where(
        and(
          eq(schema.transactions.id, current.id),
          eq(schema.transactions.status, "authorized")
        )
      )
      .returning();

    if (!updated) {
      throw new PaymentError("Concurrent void conflict", 409, "CONFLICT");
    }

    await tx.insert(schema.transactionEvents).values({
      id: generateId("evt"),
      transactionId: current.id,
      fromStatus: "authorized",
      toStatus: "voided",
      actorType: params.actorRole,
      actorId: params.actorId,
      note: "Authorization voided before capture",
    });

    return updated;
  });

  await emitWebhookEvent({
    merchantId: updatedTx.merchantId,
    transactionId: updatedTx.id,
    eventType: "payment.voided",
    data: {
      transactionId: updatedTx.id,
      reference: updatedTx.reference,
      status: updatedTx.status,
    },
  });

  return updatedTx;
}

/**
 * Issues a full or partial refund atomically, preventing over-refunding.
 */
export async function refundTransaction(params: {
  transactionId: string;
  merchantId?: string;
  amountMinor?: number;
  reason: string;
  actorId: string;
  actorRole: "admin" | "merchant";
}) {
  const db = getDb();

  const { updatedTx, refund } = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, params.transactionId))
      .limit(1);

    if (rows.length === 0) {
      throw new PaymentError("Transaction not found", 404, "TX_NOT_FOUND");
    }
    const current = rows[0];

    if (params.actorRole !== "admin" && current.merchantId !== params.merchantId) {
      throw new PaymentError("Forbidden", 403, "FORBIDDEN");
    }

    if (!isRefundableStatus(current.status as TransactionStatus)) {
      throw new PaymentError(
        `Cannot refund transaction in status '${current.status}'`,
        409,
        "INVALID_STATE_TRANSITION"
      );
    }

    const refundableRemaining =
      current.capturedAmountMinor - current.refundedAmountMinor;
    const refundAmount = params.amountMinor ?? refundableRemaining;

    if (refundAmount <= 0 || refundAmount > refundableRemaining) {
      throw new PaymentError(
        `Refund amount (${refundAmount}) exceeds refundable remaining (${refundableRemaining})`,
        400,
        "REFUND_EXCEEDS_CAPTURED"
      );
    }

    const newRefundedTotal = current.refundedAmountMinor + refundAmount;
    const nextStatus: TransactionStatus =
      newRefundedTotal === current.capturedAmountMinor
        ? "refunded"
        : "partially_refunded";

    assertTransition(current.status as TransactionStatus, nextStatus);

    const [createdRefund] = await tx
      .insert(schema.refunds)
      .values({
        id: generateId("ref"),
        transactionId: current.id,
        merchantId: current.merchantId,
        amountMinor: refundAmount,
        reason: params.reason,
        status: "succeeded",
      })
      .returning();

    const [updated] = await tx
      .update(schema.transactions)
      .set({
        status: nextStatus,
        refundedAmountMinor: newRefundedTotal,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.transactions.id, current.id),
          eq(schema.transactions.refundedAmountMinor, current.refundedAmountMinor)
        )
      )
      .returning();

    if (!updated) {
      throw new PaymentError("Concurrent refund conflict", 409, "CONFLICT");
    }

    // Deduct from merchant available balance first, or pending if available is lower
    const merchantRows = await tx
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.id, current.merchantId))
      .limit(1);
    const merchant = merchantRows[0];
    const useAvailable = merchant.availableBalanceMinor >= refundAmount;

    const ledgerDrafts = buildRefundLedgerEntries(
      current.reference,
      refundAmount,
      useAvailable ? "merchant_available" : "merchant_pending"
    );

    await tx.insert(schema.ledgerEntries).values(
      ledgerDrafts.map((d) => ({
        id: generateId("ldg"),
        merchantId: merchant.id,
        transactionId: current.id,
        refundId: createdRefund.id,
        entryType: d.entryType,
        account: d.account,
        direction: d.direction,
        amountMinor: d.amountMinor,
        currency: current.currency,
        description: d.description,
      }))
    );

    if (useAvailable) {
      await tx
        .update(schema.merchants)
        .set({
          availableBalanceMinor: sql`${schema.merchants.availableBalanceMinor} - ${refundAmount}`,
          updatedAt: new Date(),
        })
        .where(eq(schema.merchants.id, merchant.id));
    } else {
      await tx
        .update(schema.merchants)
        .set({
          pendingBalanceMinor: sql`${schema.merchants.pendingBalanceMinor} - ${refundAmount}`,
          updatedAt: new Date(),
        })
        .where(eq(schema.merchants.id, merchant.id));
    }

    await tx.insert(schema.transactionEvents).values({
      id: generateId("evt"),
      transactionId: current.id,
      fromStatus: current.status,
      toStatus: nextStatus,
      actorType: params.actorRole,
      actorId: params.actorId,
      note: `Refunded ${refundAmount} minor units (${params.reason})`,
    });

    return { updatedTx: updated, refund: createdRefund };
  });

  await emitWebhookEvent({
    merchantId: updatedTx.merchantId,
    transactionId: updatedTx.id,
    eventType: `payment.${updatedTx.status}`,
    data: {
      transactionId: updatedTx.id,
      refundId: refund.id,
      reference: updatedTx.reference,
      refundAmountMinor: refund.amountMinor,
      totalRefundedMinor: updatedTx.refundedAmountMinor,
      status: updatedTx.status,
    },
  });

  return { transaction: updatedTx, refund };
}

/**
 * Simulates a chargeback / dispute on a captured transaction.
 */
export async function disputeTransaction(params: {
  transactionId: string;
  merchantId?: string;
  actorId: string;
  actorRole: "admin" | "merchant";
}) {
  const db = getDb();

  const updatedTx = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.transactions)
      .where(eq(schema.transactions.id, params.transactionId))
      .limit(1);

    if (rows.length === 0) {
      throw new PaymentError("Transaction not found", 404, "TX_NOT_FOUND");
    }
    const current = rows[0];

    if (params.actorRole !== "admin" && current.merchantId !== params.merchantId) {
      throw new PaymentError("Forbidden", 403, "FORBIDDEN");
    }

    assertTransition(current.status as TransactionStatus, "disputed");

    const disputedMinor = current.capturedAmountMinor - current.refundedAmountMinor;
    const [updated] = await tx
      .update(schema.transactions)
      .set({ status: "disputed", updatedAt: new Date() })
      .where(eq(schema.transactions.id, current.id))
      .returning();

    await tx.insert(schema.ledgerEntries).values([
      {
        id: generateId("ldg"),
        merchantId: current.merchantId,
        transactionId: current.id,
        entryType: "dispute_hold",
        account: "merchant_available",
        direction: "debit",
        amountMinor: disputedMinor,
        currency: current.currency,
        description: `Simulated chargeback hold (${current.reference})`,
      },
      {
        id: generateId("ldg"),
        merchantId: current.merchantId,
        transactionId: current.id,
        entryType: "dispute_hold",
        account: "dispute_reserve",
        direction: "credit",
        amountMinor: disputedMinor,
        currency: current.currency,
        description: `Dispute reserve placed (${current.reference})`,
      },
    ]);

    await tx
      .update(schema.merchants)
      .set({
        availableBalanceMinor: sql`${schema.merchants.availableBalanceMinor} - ${disputedMinor}`,
        updatedAt: new Date(),
      })
      .where(eq(schema.merchants.id, current.merchantId));

    await tx.insert(schema.transactionEvents).values({
      id: generateId("evt"),
      transactionId: current.id,
      fromStatus: current.status,
      toStatus: "disputed",
      actorType: params.actorRole,
      actorId: params.actorId,
      note: "Simulated issuer chargeback dispute opened",
    });

    return updated;
  });

  await emitWebhookEvent({
    merchantId: updatedTx.merchantId,
    transactionId: updatedTx.id,
    eventType: "payment.disputed",
    data: {
      transactionId: updatedTx.id,
      reference: updatedTx.reference,
      status: updatedTx.status,
    },
  });

  return updatedTx;
}

/**
 * Simulates T+1 settlement: moves positive pending balance to available balance.
 */
export async function settleMerchantBalance(merchantId: string) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.merchants)
      .where(eq(schema.merchants.id, merchantId))
      .limit(1);

    if (rows.length === 0) {
      throw new PaymentError("Merchant not found", 404, "MERCHANT_NOT_FOUND");
    }
    const merchant = rows[0];

    if (merchant.pendingBalanceMinor <= 0) {
      throw new PaymentError("No positive pending balance to settle", 400, "NOTHING_TO_SETTLE");
    }

    const amount = merchant.pendingBalanceMinor;
    const drafts = buildSettlementLedgerEntries(amount);

    await tx.insert(schema.ledgerEntries).values(
      drafts.map((d) => ({
        id: generateId("ldg"),
        merchantId: merchant.id,
        entryType: d.entryType,
        account: d.account,
        direction: d.direction,
        amountMinor: d.amountMinor,
        currency: merchant.defaultCurrency,
        description: d.description,
      }))
    );

    const [updatedMerchant] = await tx
      .update(schema.merchants)
      .set({
        pendingBalanceMinor: 0,
        availableBalanceMinor: sql`${schema.merchants.availableBalanceMinor} + ${amount}`,
        updatedAt: new Date(),
      })
      .where(eq(schema.merchants.id, merchant.id))
      .returning();

    return { settledMinor: amount, merchant: updatedMerchant };
  });
}
