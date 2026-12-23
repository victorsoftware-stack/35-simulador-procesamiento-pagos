import { z } from "zod";
import { SUPPORTED_CURRENCIES } from "@/lib/payment-engine/ledger";

export function sanitizeText(input: string): string {
  return input
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
}

export const currencySchema = z.enum(
  SUPPORTED_CURRENCIES as [string, ...string[]]
);

export const loginSchema = z.object({
  email: z.string().email().max(160).transform((v) => v.toLowerCase().trim()),
  password: z.string().min(6).max(128),
});

export const registerSchema = z.object({
  name: z.string().min(2).max(100).transform(sanitizeText),
  email: z.string().email().max(160).transform((v) => v.toLowerCase().trim()),
  password: z.string().min(8).max(128),
  merchantName: z.string().min(2).max(100).transform(sanitizeText).optional(),
});

export const createPaymentSchema = z.object({
  merchantSlug: z.string().min(2).max(80).optional(),
  paymentLinkSlug: z.string().min(2).max(80).optional(),
  amountMinor: z.number().int().positive().max(100_000_000_00),
  currency: currencySchema.default("USD"),
  captureMethod: z.enum(["automatic", "manual"]).default("automatic"),
  methodType: z.enum(["card", "pse", "qr_wallet"]).default("card"),
  customerEmail: z
    .string()
    .email()
    .max(160)
    .transform((v) => v.toLowerCase().trim()),
  description: z
    .string()
    .max(240)
    .default("Sandbox Payment")
    .transform(sanitizeText),
  explicitScenario: z
    .enum([
      "approve",
      "insufficient_funds",
      "expired_card",
      "invalid_cvc",
      "fraud_suspected",
      "requires_3ds",
      "issuer_timeout",
      "do_not_honor",
    ])
    .optional(),
  card: z
    .object({
      number: z.string().min(13).max(23),
      expMonth: z.number().int().min(1).max(12),
      expYear: z.number().int().min(2024).max(2060),
      cvc: z.string().regex(/^\d{3,4}$/, "Invalid CVC"),
      holderName: z.string().min(2).max(120).transform(sanitizeText),
    })
    .optional(),
  pse: z
    .object({
      bankName: z.string().min(2).max(100).transform(sanitizeText),
      accountType: z.enum(["savings", "checking"]).default("savings"),
      holderName: z.string().min(2).max(120).transform(sanitizeText),
    })
    .optional(),
  qrWallet: z
    .object({
      walletProvider: z.string().min(2).max(80).transform(sanitizeText),
      holderName: z.string().min(2).max(120).transform(sanitizeText),
    })
    .optional(),
  metadata: z.record(z.string().max(40), z.string().max(160)).optional(),
});

export const verify3dsSchema = z.object({
  action: z.enum(["verify", "cancel"]).default("verify"),
  otp: z.string().max(12).optional(),
});

export const refundSchema = z.object({
  amountMinor: z.number().int().positive().optional(),
  reason: z
    .string()
    .max(160)
    .default("requested_by_customer")
    .transform(sanitizeText),
});

export const createPaymentLinkSchema = z.object({
  title: z.string().min(2).max(120).transform(sanitizeText),
  description: z.string().max(240).default("").transform(sanitizeText),
  amountMinor: z.number().int().positive().max(100_000_000_00),
  currency: currencySchema.default("USD"),
  captureMethod: z.enum(["automatic", "manual"]).default("automatic"),
  reusable: z.boolean().default(true),
});

export const createApiKeySchema = z.object({
  name: z.string().min(2).max(80).transform(sanitizeText),
  keyType: z.enum(["publishable", "secret"]),
});

export const createWebhookEndpointSchema = z.object({
  url: z.string().max(400).optional(),
  isInternalSandbox: z.boolean().default(false),
  description: z.string().max(160).default("").transform(sanitizeText),
  events: z.array(z.string().max(64)).min(1).default(["*"]),
});

export const updateMerchantConfigSchema = z.object({
  merchantId: z.string().min(2).max(80),
  feePercentBps: z.number().int().min(0).max(2000),
  feeFixedMinor: z.number().int().min(0).max(10000),
  maxTxAmountMinor: z.number().int().positive().max(100_000_000_00),
  velocityLimitPerHour: z.number().int().min(1).max(1000),
});
