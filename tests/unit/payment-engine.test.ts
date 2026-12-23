import { describe, expect, it } from "vitest";
import {
  detectCardBrand,
  extractLast4,
  isCardExpired,
  isValidLuhn,
} from "@/lib/payment-engine/luhn";
import { SANDBOX_TEST_CARDS } from "@/lib/payment-engine/test-cards";
import {
  assertTransition,
  canTransition,
} from "@/lib/payment-engine/state-machine";
import {
  buildCaptureLedgerEntries,
  buildRefundLedgerEntries,
  buildSettlementLedgerEntries,
  calculateGatewayFee,
  verifyLedgerBalance,
} from "@/lib/payment-engine/ledger";
import { evaluateRisk } from "@/lib/payment-engine/risk-and-trace";

describe("Luhn & Card Brand Detection", () => {
  it("validates all sandbox test cards with Luhn algorithm", () => {
    for (const card of SANDBOX_TEST_CARDS) {
      expect(isValidLuhn(card.pan)).toBe(true);
      expect(detectCardBrand(card.pan)).toBe(card.brand);
      expect(extractLast4(card.pan)).toHaveLength(4);
    }
  });

  it("rejects invalid Luhn checksums and short numbers", () => {
    expect(isValidLuhn("4242424242424241")).toBe(false);
    expect(isValidLuhn("123456")).toBe(false);
  });

  it("detects expired cards accurately", () => {
    const refDate = new Date("2026-06-15T00:00:00Z");
    expect(isCardExpired(5, 2026, refDate)).toBe(true);
    expect(isCardExpired(6, 2026, refDate)).toBe(false);
    expect(isCardExpired(12, 2029, refDate)).toBe(false);
  });
});

describe("Transaction State Machine", () => {
  it("allows valid 2-step auth -> capture -> partial refund -> full refund", () => {
    expect(canTransition("created", "authorized")).toBe(true);
    expect(canTransition("authorized", "captured")).toBe(true);
    expect(canTransition("captured", "partially_refunded")).toBe(true);
    expect(canTransition("partially_refunded", "refunded")).toBe(true);
  });

  it("blocks duplicate captures, refunding declined payments, and post-void capture", () => {
    expect(canTransition("captured", "captured")).toBe(false);
    expect(canTransition("succeeded", "captured")).toBe(false);
    expect(canTransition("declined", "refunded")).toBe(false);
    expect(canTransition("voided", "captured")).toBe(false);
    expect(() => assertTransition("declined", "refunded")).toThrow();
  });
});

describe("Gateway Fees & Double-Entry Ledger", () => {
  it("computes exact integer fees without rounding drift", () => {
    const fees = calculateGatewayFee({
      amountMinor: 10000, // $100.00
      currency: "USD",
      feePercentBps: 290, // 2.90% -> $2.90
      feeFixedMinor: 30, // $0.30
    });
    expect(fees.grossMinor).toBe(10000);
    expect(fees.feeMinor).toBe(320);
    expect(fees.netMinor).toBe(9680);
    expect(fees.feeMinor + fees.netMinor).toBe(fees.grossMinor);
  });

  it("produces balanced double-entry ledger lines for capture, refund, and settlement", () => {
    const fees = calculateGatewayFee({
      amountMinor: 4999,
      currency: "USD",
      feePercentBps: 290,
      feeFixedMinor: 30,
    });
    expect(verifyLedgerBalance(buildCaptureLedgerEntries("KP-TEST-1", fees))).toBe(true);
    expect(
      verifyLedgerBalance(
        buildRefundLedgerEntries("KP-TEST-1", 1500, "merchant_available")
      )
    ).toBe(true);
    expect(verifyLedgerBalance(buildSettlementLedgerEntries(4500))).toBe(true);
  });
});

describe("Antifraud Risk Engine", () => {
  it("blocks high-risk fraud scenario", () => {
    const res = evaluateRisk({
      amountMinor: 5000,
      currency: "USD",
      maxTxAmountMinor: 500000,
      recentFailedCount: 0,
      velocityLimitPerHour: 20,
      scenario: "fraud_suspected",
      customerEmail: "user@example.com",
    });
    expect(res.action).toBe("block");
    expect(res.score).toBeGreaterThanOrEqual(85);
  });

  it("triggers 3DS challenge for 3DS scenario or elevated risk", () => {
    const res = evaluateRisk({
      amountMinor: 5000,
      currency: "USD",
      maxTxAmountMinor: 500000,
      recentFailedCount: 0,
      velocityLimitPerHour: 20,
      scenario: "requires_3ds",
      customerEmail: "user@example.com",
    });
    expect(res.action).toBe("challenge_3ds");
  });
});
