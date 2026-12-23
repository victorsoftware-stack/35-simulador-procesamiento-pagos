/**
 * Pure Financial Fee Calculator, Currency Formatter, and Double-Entry Ledger Builder.
 * Uses integer minor units (cents/centavos) exclusively to guarantee zero rounding drift.
 */

export type SupportedCurrency = "USD" | "EUR" | "COP" | "MXN";

export const SUPPORTED_CURRENCIES: SupportedCurrency[] = [
  "USD",
  "EUR",
  "COP",
  "MXN",
];

export const CURRENCY_META: Record<
  SupportedCurrency,
  { symbol: string; decimals: number; fixedFeeMultiplier: number; label: string }
> = {
  USD: { symbol: "$", decimals: 2, fixedFeeMultiplier: 1, label: "USD ($)" },
  EUR: { symbol: "€", decimals: 2, fixedFeeMultiplier: 1, label: "EUR (€)" },
  COP: { symbol: "COP $", decimals: 2, fixedFeeMultiplier: 4000, label: "COP ($)" },
  MXN: { symbol: "MX$", decimals: 2, fixedFeeMultiplier: 18, label: "MXN ($)" },
};

export function isSupportedCurrency(value: string): value is SupportedCurrency {
  return SUPPORTED_CURRENCIES.includes(value as SupportedCurrency);
}

export interface FeeBreakdown {
  grossMinor: number;
  feeMinor: number;
  netMinor: number;
}

/**
 * Calculates gateway fee in integer minor units.
 * Example: 290 bps (2.90%) + 30 minor units ($0.30 USD).
 * Guarantees grossMinor === feeMinor + netMinor and feeMinor <= grossMinor.
 */
export function calculateGatewayFee(params: {
  amountMinor: number;
  currency: SupportedCurrency;
  feePercentBps: number;
  feeFixedMinor: number;
}): FeeBreakdown {
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw new Error("Amount must be a positive integer in minor units");
  }

  const multiplier = CURRENCY_META[params.currency].fixedFeeMultiplier;
  const percentFee = Math.round(
    (params.amountMinor * params.feePercentBps) / 10000
  );
  const fixedFee = params.feeFixedMinor * multiplier;
  const rawFee = percentFee + fixedFee;
  const feeMinor = Math.min(rawFee, params.amountMinor);
  const netMinor = params.amountMinor - feeMinor;

  return {
    grossMinor: params.amountMinor,
    feeMinor,
    netMinor,
  };
}

export interface LedgerEntryDraft {
  entryType: string;
  account:
    | "customer_clearing"
    | "gateway_fees"
    | "merchant_pending"
    | "merchant_available"
    | "dispute_reserve";
  direction: "debit" | "credit";
  amountMinor: number;
  description: string;
}

/**
 * Generates balanced double-entry ledger lines for a captured payment.
 * Sum(debits) === Sum(credits) === grossMinor.
 */
export function buildCaptureLedgerEntries(
  reference: string,
  fees: FeeBreakdown
): LedgerEntryDraft[] {
  const entries: LedgerEntryDraft[] = [
    {
      entryType: "charge_gross",
      account: "customer_clearing",
      direction: "debit",
      amountMinor: fees.grossMinor,
      description: `Customer charge clearing (${reference})`,
    },
    {
      entryType: "merchant_net_pending",
      account: "merchant_pending",
      direction: "credit",
      amountMinor: fees.netMinor,
      description: `Merchant net receivable (${reference})`,
    },
  ];

  if (fees.feeMinor > 0) {
    entries.push({
      entryType: "gateway_fee",
      account: "gateway_fees",
      direction: "credit",
      amountMinor: fees.feeMinor,
      description: `KoraPay processing fee (${reference})`,
    });
  }

  return entries;
}

/**
 * Generates balanced double-entry ledger lines for a full or partial refund.
 */
export function buildRefundLedgerEntries(
  reference: string,
  refundAmountMinor: number,
  sourceAccount: "merchant_available" | "merchant_pending"
): LedgerEntryDraft[] {
  return [
    {
      entryType: "refund_merchant",
      account: sourceAccount,
      direction: "debit",
      amountMinor: refundAmountMinor,
      description: `Merchant refund debit (${reference})`,
    },
    {
      entryType: "refund_clearing",
      account: "customer_clearing",
      direction: "credit",
      amountMinor: refundAmountMinor,
      description: `Customer refund credit (${reference})`,
    },
  ];
}

/**
 * Generates balanced double-entry ledger lines for settling pending -> available balance.
 */
export function buildSettlementLedgerEntries(
  amountMinor: number
): LedgerEntryDraft[] {
  return [
    {
      entryType: "settlement_debit_pending",
      account: "merchant_pending",
      direction: "debit",
      amountMinor,
      description: "Simulated T+1 settlement from pending balance",
    },
    {
      entryType: "settlement_credit_available",
      account: "merchant_available",
      direction: "credit",
      amountMinor,
      description: "Simulated T+1 settlement to available balance",
    },
  ];
}

export function verifyLedgerBalance(entries: LedgerEntryDraft[]): boolean {
  let debits = 0;
  let credits = 0;
  for (const e of entries) {
    if (e.direction === "debit") debits += e.amountMinor;
    else credits += e.amountMinor;
  }
  return debits === credits;
}

export function formatMoney(
  amountMinor: number,
  currency: string = "USD",
  locale: string = "en-US"
): string {
  const safeCurrency = isSupportedCurrency(currency) ? currency : "USD";
  const amount = amountMinor / 100;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: safeCurrency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${CURRENCY_META[safeCurrency].symbol}${amount.toFixed(2)}`;
  }
}
