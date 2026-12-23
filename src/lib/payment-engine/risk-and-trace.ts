import type { NetworkTraceStep } from "@/db/schema";
import type { TestScenario } from "./test-cards";
import type { SupportedCurrency } from "./ledger";

export interface RiskEvaluationInput {
  amountMinor: number;
  currency: SupportedCurrency;
  maxTxAmountMinor: number;
  recentFailedCount: number;
  velocityLimitPerHour: number;
  scenario: TestScenario;
  customerEmail: string;
}

export interface RiskEvaluationResult {
  score: number; // 0-100
  flags: string[];
  action: "allow" | "challenge_3ds" | "block";
}

/**
 * Pure Antifraud Risk Engine (deterministic scoring 0-100).
 */
export function evaluateRisk(input: RiskEvaluationInput): RiskEvaluationResult {
  let score = 8; // Base low score
  const flags: string[] = [];

  if (input.scenario === "fraud_suspected") {
    score = 94;
    flags.push("HIGH_RISK_BIN_SIGNATURE", "ISSUER_FRAUD_ADVISORY");
    return { score, flags, action: "block" };
  }

  if (input.amountMinor > input.maxTxAmountMinor) {
    score += 65;
    flags.push("AMOUNT_EXCEEDS_MERCHANT_CAP");
  } else if (input.amountMinor >= input.maxTxAmountMinor * 0.5) {
    score += 32;
    flags.push("HIGH_VALUE_TRANSACTION");
  }

  if (input.recentFailedCount >= input.velocityLimitPerHour) {
    score += 75;
    flags.push("VELOCITY_LIMIT_EXCEEDED");
  } else if (input.recentFailedCount >= Math.max(3, Math.floor(input.velocityLimitPerHour / 3))) {
    score += 28;
    flags.push("ELEVATED_FAILURE_VELOCITY");
  }

  if (
    input.customerEmail.toLowerCase().includes("fraud") ||
    input.customerEmail.toLowerCase().endsWith(".ru")
  ) {
    score += 45;
    flags.push("SUSPICIOUS_EMAIL_PATTERN");
  }

  if (input.scenario === "requires_3ds") {
    score = Math.max(score, 55);
    flags.push("3DS_MANDATED_BY_ISSUER");
  }

  score = Math.min(100, Math.max(0, score));

  if (score >= 85) {
    return { score, flags, action: "block" };
  }
  if (score >= 50 || input.scenario === "requires_3ds") {
    return { score, flags, action: "challenge_3ds" };
  }
  return { score, flags, action: "allow" };
}

/**
 * Builds the realistic step-by-step network journey trace for the visual simulator:
 * Client -> KoraPay Gateway -> Antifraud Engine -> Acquirer -> Card Network -> Issuer Bank
 */
export function buildNetworkTrace(params: {
  methodType: "card" | "pse" | "qr_wallet";
  brand: string;
  risk: RiskEvaluationResult;
  scenario: TestScenario;
  captureMethod: "automatic" | "manual";
}): NetworkTraceStep[] {
  const now = Date.now();
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  const steps: NetworkTraceStep[] = [
    {
      hop: "1. Client Tokenization",
      actor: "client",
      status: "ok",
      latencyMs: 18,
      code: "TOK_OK",
      detail:
        params.methodType === "card"
          ? `Card tokenized (${params.brand.toUpperCase()}) — PAN & CVV discarded`
          : `Payment method initialized (${params.methodType.toUpperCase()})`,
      timestamp: iso(18),
    },
    {
      hop: "2. KoraPay Gateway Validation",
      actor: "gateway",
      status: "ok",
      latencyMs: 24,
      code: "GW_VALID",
      detail: "Schema, currency, idempotency & merchant configuration verified",
      timestamp: iso(42),
    },
    {
      hop: "3. Antifraud & Risk Scoring",
      actor: "antifraud",
      status:
        params.risk.action === "block"
          ? "error"
          : params.risk.action === "challenge_3ds"
            ? "warn"
            : "ok",
      latencyMs: 39,
      code: `RISK_${params.risk.score}`,
      detail:
        params.risk.flags.length > 0
          ? `Score ${params.risk.score}/100 — Flags: ${params.risk.flags.join(", ")}`
          : `Score ${params.risk.score}/100 — Low risk cleared`,
      timestamp: iso(81),
    },
  ];

  if (params.risk.action === "block") {
    return steps;
  }

  steps.push({
    hop: "4. Acquirer Routing",
    actor: "acquirer",
    status: "ok",
    latencyMs: 52,
    code: "ACQ_ROUTED",
    detail: `Routed to sandbox acquirer (${params.captureMethod} capture)`,
    timestamp: iso(133),
  });

  steps.push({
    hop: "5. Payment Network Switch",
    actor: "network",
    status: "ok",
    latencyMs: 64,
    code: "NET_SWITCH",
    detail: `ISO 8583 authorization request forwarded via ${params.brand.toUpperCase()} sandbox switch`,
    timestamp: iso(197),
  });

  if (params.risk.action === "challenge_3ds") {
    steps.push({
      hop: "6. Issuer Bank (3DS ACS)",
      actor: "issuer",
      status: "warn",
      latencyMs: 95,
      code: "3DS_REQUIRED",
      detail: "Issuer ACS requires interactive 3D Secure OTP authentication",
      timestamp: iso(292),
    });
    return steps;
  }

  const issuerOutcome: Record<
    TestScenario,
    { status: "ok" | "error"; code: string; latency: number; detail: string }
  > = {
    approve: {
      status: "ok",
      code: "ISO_00",
      latency: 112,
      detail:
        params.captureMethod === "automatic"
          ? "Approved and settled by issuer bank (ISO 00)"
          : "Funds reserved (Authorized) awaiting merchant capture (ISO 00)",
    },
    insufficient_funds: {
      status: "error",
      code: "ISO_51",
      latency: 128,
      detail: "Declined by issuer: Insufficient funds (ISO 51)",
    },
    expired_card: {
      status: "error",
      code: "ISO_54",
      latency: 94,
      detail: "Declined by issuer: Expired card (ISO 54)",
    },
    invalid_cvc: {
      status: "error",
      code: "ISO_82",
      latency: 88,
      detail: "Declined by issuer: Security code (CVC/CVV) mismatch (ISO 82)",
    },
    fraud_suspected: {
      status: "error",
      code: "ISO_59",
      latency: 75,
      detail: "Declined by issuer: Suspected fraud (ISO 59)",
    },
    do_not_honor: {
      status: "error",
      code: "ISO_05",
      latency: 105,
      detail: "Declined by issuer: Do not honor (ISO 05)",
    },
    issuer_timeout: {
      status: "error",
      code: "ISO_91",
      latency: 1850,
      detail: "Issuer switch unreachable — gateway timeout (ISO 91)",
    },
    requires_3ds: {
      status: "ok",
      code: "3DS_REQUIRED",
      latency: 95,
      detail: "3DS authentication requested",
    },
  };

  const outcome = issuerOutcome[params.scenario];
  steps.push({
    hop: "6. Issuing Bank Decision",
    actor: "issuer",
    status: outcome.status,
    latencyMs: outcome.latency,
    code: outcome.code,
    detail: outcome.detail,
    timestamp: iso(197 + outcome.latency),
  });

  return steps;
}
