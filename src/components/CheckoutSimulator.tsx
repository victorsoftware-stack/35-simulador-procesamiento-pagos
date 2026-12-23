"use client";

import React, { useMemo, useState } from "react";
import {
  Building2,
  Check,
  Copy,
  CreditCard,
  Lock,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders";
import { StatusBadge } from "@/components/StatusBadge";
import { NetworkTraceVisualizer } from "@/components/NetworkTraceVisualizer";
import { SANDBOX_TEST_CARDS } from "@/lib/payment-engine/test-cards";
import { detectCardBrand } from "@/lib/payment-engine/luhn";
import {
  formatMoney,
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from "@/lib/payment-engine/ledger";
import type { NetworkTraceStep } from "@/db/schema";

interface LockedPaymentLink {
  slug: string;
  title: string;
  description: string;
  amountMinor: number;
  currency: SupportedCurrency;
  captureMethod: "automatic" | "manual";
  merchantName: string;
}

interface TransactionResponse {
  id: string;
  reference: string;
  status: string;
  amountMinor: number;
  capturedAmountMinor: number;
  feeMinor: number;
  netAmountMinor: number;
  currency: string;
  riskScore: number;
  riskFlagsJson: string[];
  declineCode: string | null;
  declineReason: string | null;
  networkTraceJson: NetworkTraceStep[];
}

export function CheckoutSimulator({
  lockedLink,
}: {
  lockedLink?: LockedPaymentLink;
}) {
  const { locale, t } = useApp();

  const [methodType, setMethodType] = useState<"card" | "pse" | "qr_wallet">("card");
  const [amountInput, setAmountInput] = useState<string>(
    lockedLink ? (lockedLink.amountMinor / 100).toFixed(2) : "49.00"
  );
  const [currency, setCurrency] = useState<SupportedCurrency>(
    lockedLink?.currency ?? "USD"
  );
  const [captureMethod, setCaptureMethod] = useState<"automatic" | "manual">(
    lockedLink?.captureMethod ?? "automatic"
  );
  const [customerEmail, setCustomerEmail] = useState("cliente@sandbox.dev");
  const [description, setDescription] = useState(
    lockedLink?.title ?? "Suscripción KoraPay Pro (Sandbox)"
  );

  // Card inputs (in-memory only, never persisted)
  const [cardNumber, setCardNumber] = useState("4242 4242 4242 4242");
  const [cardHolder, setCardHolder] = useState("MARIA GONZALEZ");
  const [expiry, setExpiry] = useState("12/29");
  const [cvc, setCvc] = useState("424");

  // PSE / QR inputs
  const [bankName, setBankName] = useState("Bancolombia Sandbox");
  const [walletProvider, setWalletProvider] = useState("KoraWallet QR");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Result & 3DS state
  const [resultTx, setResultTx] = useState<TransactionResponse | null>(null);
  const [threeDsOpen, setThreeDsOpen] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [threeDsError, setThreeDsError] = useState<string | null>(null);
  const [verifying3ds, setVerifying3ds] = useState(false);

  const detectedBrand = useMemo(() => detectCardBrand(cardNumber), [cardNumber]);

  const formatCardDisplay = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 16);
    return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
  };

  const applyTestCard = (card: (typeof SANDBOX_TEST_CARDS)[number]) => {
    setMethodType("card");
    setCardNumber(formatCardDisplay(card.pan));
    setExpiry(
      `${String(card.expMonth).padStart(2, "0")}/${String(card.expYear).slice(-2)}`
    );
    setCvc(card.cvc);
    setError(null);
  };

  const copyCardNumber = async (id: string, pan: string) => {
    try {
      await navigator.clipboard.writeText(pan);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard may be restricted in headless contexts
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const parsedAmount = Number.parseFloat(amountInput);
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        setError("Amount must be greater than zero");
        setSubmitting(false);
        return;
      }
      const amountMinor = lockedLink
        ? lockedLink.amountMinor
        : Math.round(parsedAmount * 100);

      const payload: Record<string, unknown> = {
        paymentLinkSlug: lockedLink?.slug,
        amountMinor,
        currency,
        captureMethod,
        methodType,
        customerEmail,
        description,
      };

      if (methodType === "card") {
        const [mmStr, yyStr] = expiry.split("/");
        const expMonth = Number.parseInt(mmStr ?? "", 10);
        const rawYear = Number.parseInt(yyStr ?? "", 10);
        const expYear = rawYear < 100 ? 2000 + rawYear : rawYear;
        payload.card = {
          number: cardNumber.replace(/\D/g, ""),
          expMonth,
          expYear,
          cvc: cvc.replace(/\D/g, ""),
          holderName: cardHolder,
        };
      } else if (methodType === "pse") {
        payload.pse = {
          bankName,
          accountType: "savings",
          holderName: cardHolder || "PSE User",
        };
      } else {
        payload.qrWallet = {
          walletProvider,
          holderName: cardHolder || "QR Wallet User",
        };
      }

      const idempotencyKey = `chk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      const res = await fetch("/api/payments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Payment request failed");
        setSubmitting(false);
        return;
      }

      setResultTx(data.transaction);
      if (data.threeDsRequired || data.transaction?.status === "requires_3ds") {
        setOtpInput("");
        setThreeDsError(null);
        setThreeDsOpen(true);
      }
    } catch {
      setError("Network error while communicating with sandbox gateway");
    } finally {
      setSubmitting(false);
    }
  };

  const handle3dsAction = async (action: "verify" | "cancel") => {
    if (!resultTx) return;
    setVerifying3ds(true);
    setThreeDsError(null);
    try {
      const res = await fetch(`/api/payments/${resultTx.id}/verify-3ds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          otp: action === "verify" ? otpInput : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setThreeDsError(data.error ?? "OTP verification failed");
        setVerifying3ds(false);
        return;
      }
      setResultTx(data.transaction);
      setThreeDsOpen(false);
    } catch {
      setThreeDsError("Network error during 3DS verification");
    } finally {
      setVerifying3ds(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Interactive Checkout Form or Receipt */}
      <div className="lg:col-span-7">
        <div className="rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-sm dark:border-slate-800 dark:bg-slate-950/90">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                {lockedLink ? lockedLink.title : t.checkout.title}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lockedLink
                  ? `${lockedLink.merchantName} • ${lockedLink.description}`
                  : t.checkout.subtitle}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <Lock className="h-3 w-3" />
              TLS + Tokenized
            </span>
          </div>

          {resultTx && !threeDsOpen ? (
            <div className="space-y-5" data-testid="payment-result">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 dark:border-slate-800 dark:bg-slate-900/70">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t.checkout.receiptTitle}
                    </p>
                    <p className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-white">
                      {resultTx.reference}
                    </p>
                  </div>
                  <StatusBadge status={resultTx.status} />
                </div>

                {resultTx.declineReason && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <span className="font-mono font-semibold">
                        [{resultTx.declineCode}]
                      </span>{" "}
                      {resultTx.declineReason}
                    </div>
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div className="rounded-lg bg-white p-3 dark:bg-slate-950">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t.checkout.amount}
                    </span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                      {formatMoney(resultTx.amountMinor, resultTx.currency)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white p-3 dark:bg-slate-950">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t.checkout.fee}
                    </span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                      {formatMoney(resultTx.feeMinor, resultTx.currency)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white p-3 dark:bg-slate-950">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t.checkout.net}
                    </span>
                    <p className="mt-0.5 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {formatMoney(resultTx.netAmountMinor, resultTx.currency)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white p-3 dark:bg-slate-950">
                    <span className="text-slate-500 dark:text-slate-400">
                      {t.checkout.riskScore}
                    </span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 dark:text-white">
                      {resultTx.riskScore}/100
                    </p>
                  </div>
                </div>
              </div>

              <NetworkTraceVisualizer
                steps={resultTx.networkTraceJson}
                title={t.checkout.traceTitle}
              />

              <button
                type="button"
                onClick={() => setResultTx(null)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                <RefreshCw className="h-4 w-4" />
                {t.checkout.newPayment}
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Payment Method Tabs */}
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: "card" as const, icon: CreditCard, label: t.checkout.paymentMethods.card },
                  { id: "pse" as const, icon: Building2, label: t.checkout.paymentMethods.pse },
                  { id: "qr_wallet" as const, icon: QrCode, label: t.checkout.paymentMethods.qr_wallet },
                ].map((m) => {
                  const Icon = m.icon;
                  const active = methodType === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMethodType(m.id)}
                      className={`flex flex-col items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                        active
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span className="text-center">{m.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Amount, Currency, Capture Mode */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t.checkout.amount}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.50"
                    required
                    disabled={!!lockedLink}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    data-testid="checkout-amount"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t.checkout.currency}
                  </label>
                  <select
                    disabled={!!lockedLink}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t.checkout.captureMode}
                  </label>
                  <select
                    disabled={!!lockedLink}
                    value={captureMethod}
                    onChange={(e) =>
                      setCaptureMethod(e.target.value as "automatic" | "manual")
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option value="automatic">{t.checkout.captureAuto}</option>
                    <option value="manual">{t.checkout.captureManual}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t.checkout.email}
                  </label>
                  <input
                    type="email"
                    required
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    data-testid="checkout-email"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {t.checkout.description}
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!!lockedLink}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {methodType === "card" && (
                <>
                  {/* Interactive Credit Card Preview */}
                  <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-indigo-800 p-5 text-white shadow-lg">
                    <div className="flex items-center justify-between">
                      <span className="rounded bg-white/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest">
                        SANDBOX CARD
                      </span>
                      <span className="font-mono text-sm font-bold uppercase tracking-wider text-indigo-200">
                        {detectedBrand}
                      </span>
                    </div>
                    <p className="mt-5 font-mono text-lg tracking-widest sm:text-xl">
                      {cardNumber || "•••• •••• •••• ••••"}
                    </p>
                    <div className="mt-5 flex items-end justify-between text-xs">
                      <div>
                        <p className="text-[10px] uppercase text-indigo-200/70">
                          {t.checkout.cardHolder}
                        </p>
                        <p className="font-semibold uppercase tracking-wide">
                          {cardHolder || "SANDBOX USER"}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] uppercase text-indigo-200/70">
                          EXP
                        </p>
                        <p className="font-mono font-semibold">{expiry || "12/29"}</p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {t.checkout.cardNumber}
                      </label>
                      <input
                        type="text"
                        required
                        value={cardNumber}
                        onChange={(e) => setCardNumber(formatCardDisplay(e.target.value))}
                        data-testid="card-number"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="sm:col-span-1">
                        <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t.checkout.cardHolder}
                        </label>
                        <input
                          type="text"
                          required
                          value={cardHolder}
                          onChange={(e) => setCardHolder(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t.checkout.expiry}
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="12/29"
                          value={expiry}
                          onChange={(e) => setExpiry(e.target.value)}
                          data-testid="card-expiry"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t.checkout.cvc}
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={4}
                          value={cvc}
                          onChange={(e) => setCvc(e.target.value.replace(/\D/g, ""))}
                          data-testid="card-cvc"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {methodType === "pse" && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {t.checkout.bankName}
                    </label>
                    <select
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    >
                      <option>Bancolombia Sandbox</option>
                      <option>Davivienda Sandbox</option>
                      <option>Banco de Bogotá Sandbox</option>
                      <option>Nequi / Open Banking Demo</option>
                    </select>
                  </div>
                </div>
              )}

              {methodType === "qr_wallet" && (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 p-5 text-center dark:border-indigo-500/40 dark:bg-indigo-950/20">
                  <QrCode className="h-16 w-16 text-indigo-600 dark:text-indigo-400" />
                  <select
                    value={walletProvider}
                    onChange={(e) => setWalletProvider(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  >
                    <option>KoraWallet QR</option>
                    <option>Bre-B / CoDi Sandbox</option>
                    <option>Apple/Google Pay Token Demo</option>
                  </select>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="pay-submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" />
                {submitting ? t.checkout.processing : t.checkout.payButton}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Right: Deterministic Test Cards Quick Guide */}
      <div className="lg:col-span-5">
        <div className="rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/90">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.checkout.testCardsTitle}
            </h2>
          </div>
          <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
            {t.checkout.testCardsHint}
          </p>

          <div className="space-y-2.5">
            {SANDBOX_TEST_CARDS.map((card) => (
              <div
                key={card.id}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-indigo-500/50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {locale === "es" ? card.labelEs : card.labelEn}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-indigo-700 dark:text-indigo-300">
                      {formatCardDisplay(card.pan)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {locale === "es" ? card.descriptionEs : card.descriptionEn}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => applyTestCard(card)}
                      data-testid={`autofill-${card.id}`}
                      className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                    >
                      {t.checkout.autofill}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyCardNumber(card.id, card.pan)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                    >
                      {copiedId === card.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-500" />
                          {t.checkout.copied}
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          {t.checkout.copy}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive 3D Secure (3DS) OTP Modal */}
      {threeDsOpen && resultTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          data-testid="threeds-modal"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-950">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {t.checkout.threeDs.title}
                </h3>
                <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {resultTx.reference} •{" "}
                  {formatMoney(resultTx.amountMinor, resultTx.currency)}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t.checkout.threeDs.subtitle}
            </p>
            <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50 p-2.5 text-xs font-semibold text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200">
              {t.checkout.threeDs.hint}
            </div>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t.checkout.threeDs.otpLabel}
              </label>
              <input
                type="text"
                maxLength={6}
                placeholder="123456"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ""))}
                data-testid="threeds-otp-input"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>

            {threeDsError && (
              <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-400">
                {threeDsError}
              </p>
            )}

            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={verifying3ds}
                onClick={() => handle3dsAction("cancel")}
                className="flex-1 rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {t.checkout.threeDs.cancel}
              </button>
              <button
                type="button"
                disabled={verifying3ds || otpInput.length < 4}
                onClick={() => handle3dsAction("verify")}
                data-testid="threeds-verify-btn"
                className="flex-1 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {t.checkout.threeDs.verify}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
