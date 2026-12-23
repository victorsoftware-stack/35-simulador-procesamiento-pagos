"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  RefreshCw,
  Scale,
  Settings,
  ShieldAlert,
  Wallet,
  Webhook,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/AppProviders";
import { StatusBadge } from "@/components/StatusBadge";
import { NetworkTraceVisualizer } from "@/components/NetworkTraceVisualizer";
import {
  formatMoney,
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
} from "@/lib/payment-engine/ledger";
import type { NetworkTraceStep } from "@/db/schema";

type TabId =
  | "overview"
  | "transactions"
  | "links"
  | "ledger"
  | "developers"
  | "admin";

interface UserInfo {
  id: string;
  email: string;
  name: string;
  role: "admin" | "merchant" | "developer";
  merchantId: string | null;
}

interface MerchantInfo {
  id: string;
  name: string;
  slug: string;
  defaultCurrency: string;
  feePercentBps: number;
  feeFixedMinor: number;
  pendingBalanceMinor: number;
  availableBalanceMinor: number;
  maxTxAmountMinor: number;
  velocityLimitPerHour: number;
}

interface TxRow {
  id: string;
  reference: string;
  status: string;
  amountMinor: number;
  capturedAmountMinor: number;
  refundedAmountMinor: number;
  feeMinor: number;
  netAmountMinor: number;
  currency: string;
  captureMethod: string;
  riskScore: number;
  riskFlagsJson: string[];
  declineCode: string | null;
  declineReason: string | null;
  networkTraceJson: NetworkTraceStep[];
  customerEmail: string;
  description: string;
  createdAt: string;
  paymentMethod?: {
    type: string;
    brand: string;
    last4: string;
    holderName: string;
  } | null;
}

interface TxDetail {
  transaction: TxRow;
  paymentMethod: TxRow["paymentMethod"];
  events: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    actorType: string;
    note: string;
    createdAt: string;
  }>;
  refunds: Array<{
    id: string;
    amountMinor: number;
    reason: string;
    createdAt: string;
  }>;
}

interface PaymentLinkRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  amountMinor: number;
  currency: string;
  captureMethod: string;
  reusable: boolean;
  active: boolean;
}

interface LedgerRow {
  id: string;
  entryType: string;
  account: string;
  direction: "debit" | "credit";
  amountMinor: number;
  currency: string;
  description: string;
  createdAt: string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  keyType: string;
  keyPrefix: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

interface WebhookEndpointRow {
  id: string;
  url: string;
  isInternalSandbox: boolean;
  description: string;
  secretPrefix: string;
  active: boolean;
}

interface WebhookDeliveryRow {
  id: string;
  eventType: string;
  signatureHeader: string;
  status: string;
  httpStatus: number | null;
  responseBody: string | null;
  attempts: number;
  createdAt: string;
}

interface InboxRow {
  id: string;
  eventType: string;
  signatureHeader: string;
  signatureValid: boolean;
  payloadJson: Record<string, unknown>;
  receivedAt: string;
}

export default function DashboardPage() {
  const { t } = useApp();
  const router = useRouter();

  const [tab, setTab] = useState<TabId>("overview");
  const [loading, setLoading] = useState(true);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [user, setUser] = useState<UserInfo | null>(null);
  const [merchant, setMerchant] = useState<MerchantInfo | null>(null);
  const [kpis, setKpis] = useState({
    totalTransactions: 0,
    grossVolumeMinor: 0,
    totalFeesMinor: 0,
    totalRefundedMinor: 0,
    netVolumeMinor: 0,
    approvalRate: 100,
    disputedCount: 0,
    avgRiskScore: 0,
    pendingBalanceMinor: 0,
    availableBalanceMinor: 0,
  });

  // Transactions state
  const [transactions, setTransactions] = useState<TxRow[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTx, setSelectedTx] = useState<TxDetail | null>(null);
  const [partialRefundInput, setPartialRefundInput] = useState("10.00");
  const [actionBusy, setActionBusy] = useState(false);

  // Links state
  const [links, setLinks] = useState<PaymentLinkRow[]>([]);
  const [newLinkTitle, setNewLinkTitle] = useState("");
  const [newLinkDesc, setNewLinkDesc] = useState("");
  const [newLinkAmount, setNewLinkAmount] = useState("25.00");
  const [newLinkCurrency, setNewLinkCurrency] = useState<SupportedCurrency>("USD");
  const [newLinkCapture, setNewLinkCapture] = useState<"automatic" | "manual">("automatic");

  // Ledger state
  const [ledgerEntries, setLedgerEntries] = useState<LedgerRow[]>([]);
  const [ledgerSummary, setLedgerSummary] = useState({
    totalDebits: 0,
    totalCredits: 0,
    balanced: true,
  });

  // Developers state
  const [apiKeys, setApiKeys] = useState<ApiKeyRow[]>([]);
  const [newKeyName, setNewKeyName] = useState("Backend Integration Key");
  const [newKeyType, setNewKeyType] = useState<"publishable" | "secret">("secret");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  const [whEndpoints, setWhEndpoints] = useState<WebhookEndpointRow[]>([]);
  const [whDeliveries, setWhDeliveries] = useState<WebhookDeliveryRow[]>([]);
  const [whInbox, setWhInbox] = useState<InboxRow[]>([]);
  const [whUrl, setWhUrl] = useState("");
  const [whInternal, setWhInternal] = useState(true);
  const [whDesc, setWhDesc] = useState("");
  const [revealedWhSecret, setRevealedWhSecret] = useState<string | null>(null);

  // Admin state
  const [allMerchants, setAllMerchants] = useState<MerchantInfo[]>([]);

  const flash = (msg: string, isError = false) => {
    if (isError) {
      setErrorMsg(msg);
      setBannerMsg(null);
    } else {
      setBannerMsg(msg);
      setErrorMsg(null);
    }
    setTimeout(() => {
      setBannerMsg(null);
      setErrorMsg(null);
    }, 5000);
  };

  const loadOverview = useCallback(async () => {
    const res = await fetch("/api/dashboard/overview");
    if (res.status === 401) {
      router.push("/login");
      return false;
    }
    if (!res.ok) return false;
    const data = await res.json();
    setUser(data.user);
    setMerchant(data.merchant);
    setKpis(data.kpis);
    return true;
  }, [router]);

  const loadTransactions = useCallback(async () => {
    const qs = statusFilter !== "all" ? `?status=${statusFilter}` : "";
    const res = await fetch(`/api/payments${qs}`);
    if (res.ok) {
      const data = await res.json();
      setTransactions(data.transactions ?? []);
    }
  }, [statusFilter]);

  const loadLinks = useCallback(async () => {
    const res = await fetch("/api/payment-links");
    if (res.ok) {
      const data = await res.json();
      setLinks(data.links ?? []);
    }
  }, []);

  const loadLedger = useCallback(async () => {
    const res = await fetch("/api/ledger");
    if (res.ok) {
      const data = await res.json();
      setLedgerEntries(data.entries ?? []);
      setLedgerSummary(data.summary);
    }
  }, []);

  const loadDevelopers = useCallback(async () => {
    const [kRes, wRes] = await Promise.all([
      fetch("/api/developers/api-keys"),
      fetch("/api/developers/webhooks"),
    ]);
    if (kRes.ok) {
      const d = await kRes.json();
      setApiKeys(d.keys ?? []);
    }
    if (wRes.ok) {
      const d = await wRes.json();
      setWhEndpoints(d.endpoints ?? []);
      setWhDeliveries(d.deliveries ?? []);
      setWhInbox(d.inbox ?? []);
    }
  }, []);

  const loadAdmin = useCallback(async () => {
    const res = await fetch("/api/admin/merchants");
    if (res.ok) {
      const d = await res.json();
      setAllMerchants(d.merchants ?? []);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const ok = await loadOverview();
      if (ok && active) {
        await Promise.all([loadTransactions(), loadLinks(), loadLedger(), loadDevelopers()]);
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadOverview, loadTransactions, loadLinks, loadLedger, loadDevelopers]);

  const handleSelectTab = (nextTab: TabId) => {
    setTab(nextTab);
    if (user?.role === "admin" && nextTab === "admin") {
      void loadAdmin();
    }
  };

  const inspectTransaction = async (id: string) => {
    const res = await fetch(`/api/payments/${id}`);
    if (res.ok) {
      const data: TxDetail = await res.json();
      setSelectedTx(data);
      const remaining =
        data.transaction.capturedAmountMinor - data.transaction.refundedAmountMinor;
      if (remaining > 0) {
        setPartialRefundInput((Math.min(remaining, 1000) / 100).toFixed(2));
      }
    }
  };

  const runTxAction = async (
    txId: string,
    action: "capture" | "void" | "refund-full" | "refund-partial" | "dispute"
  ) => {
    setActionBusy(true);
    try {
      let endpoint = `/api/payments/${txId}/${action}`;
      let body: Record<string, unknown> = {};
      if (action === "refund-full") {
        endpoint = `/api/payments/${txId}/refund`;
        body = { reason: "full_refund_from_dashboard" };
      } else if (action === "refund-partial") {
        endpoint = `/api/payments/${txId}/refund`;
        const minor = Math.round(Number.parseFloat(partialRefundInput) * 100);
        if (!Number.isFinite(minor) || minor <= 0) {
          flash("Invalid partial refund amount", true);
          setActionBusy(false);
          return;
        }
        body = { amountMinor: minor, reason: "partial_refund_from_dashboard" };
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        flash(data.error ?? "Action failed", true);
      } else {
        flash(`Action '${action}' succeeded`);
        await Promise.all([
          loadOverview(),
          loadTransactions(),
          loadLedger(),
          loadDevelopers(),
          inspectTransaction(txId),
        ]);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleSettle = async () => {
    setActionBusy(true);
    try {
      const res = await fetch("/api/dashboard/settle", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        flash(data.error ?? "Settlement failed", true);
      } else {
        flash(
          `Settled ${formatMoney(data.settledMinor, merchant?.defaultCurrency ?? "USD")} to Available Balance`
        );
        await Promise.all([loadOverview(), loadLedger()]);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = Math.round(Number.parseFloat(newLinkAmount) * 100);
    const res = await fetch("/api/payment-links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newLinkTitle,
        description: newLinkDesc,
        amountMinor,
        currency: newLinkCurrency,
        captureMethod: newLinkCapture,
        reusable: true,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      flash(data.error ?? "Failed to create link", true);
    } else {
      setNewLinkTitle("");
      setNewLinkDesc("");
      flash(`Payment link created: /checkout/${data.link.slug}`);
      await loadLinks();
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/developers/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newKeyName, keyType: newKeyType }),
    });
    const data = await res.json();
    if (!res.ok) {
      flash(data.error ?? "Failed to create key", true);
    } else {
      setRevealedKey(data.rawKey);
      flash("API Key created. Copy it now — it will not be shown again.");
      await loadDevelopers();
    }
  };

  const handleRevokeKey = async (id: string) => {
    const res = await fetch(`/api/developers/api-keys/${id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      flash("API Key revoked");
      await loadDevelopers();
    }
  };

  const handleRegisterWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/developers/webhooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: whInternal ? undefined : whUrl,
        isInternalSandbox: whInternal,
        description: whDesc,
        events: ["*"],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      flash(data.error ?? "Failed to register webhook", true);
    } else {
      setRevealedWhSecret(data.signingSecret);
      setWhUrl("");
      setWhDesc("");
      flash("Webhook endpoint registered");
      await loadDevelopers();
    }
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    const res = await fetch(`/api/developers/webhooks/${deliveryId}/retry`, {
      method: "POST",
    });
    if (res.ok) {
      flash("Webhook delivery retried");
      await loadDevelopers();
    }
  };

  const handleSaveAdminMerchant = async (m: MerchantInfo) => {
    const res = await fetch("/api/admin/merchants", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        merchantId: m.id,
        feePercentBps: m.feePercentBps,
        feeFixedMinor: m.feeFixedMinor,
        maxTxAmountMinor: m.maxTxAmountMinor,
        velocityLimitPerHour: m.velocityLimitPerHour,
      }),
    });
    if (res.ok) {
      flash(`Updated rules for ${m.name}`);
      await loadAdmin();
    } else {
      const d = await res.json();
      flash(d.error ?? "Update failed", true);
    }
  };

  const filteredTx = transactions.filter((tx) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      tx.reference.toLowerCase().includes(q) ||
      tx.customerEmail.toLowerCase().includes(q) ||
      tx.description.toLowerCase().includes(q)
    );
  });

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-sm text-slate-500">
        Loading KoraPay Sandbox Console...
      </div>
    );
  }

  const canMutateFinance = user?.role === "admin" || user?.role === "merchant";

  const tabs: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "overview", label: t.dashboard.tabs.overview, icon: Activity },
    { id: "transactions", label: t.dashboard.tabs.transactions, icon: Wallet },
    { id: "links", label: t.dashboard.tabs.links, icon: Link2 },
    { id: "ledger", label: t.dashboard.tabs.ledger, icon: Scale },
    { id: "developers", label: t.dashboard.tabs.developers, icon: Code2 },
  ];
  if (user?.role === "admin") {
    tabs.push({ id: "admin", label: t.dashboard.tabs.admin, icon: Settings });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-950/90">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              {merchant?.name ?? "KoraPay Console"}
            </h1>
            <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[11px] font-bold uppercase text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
              {user?.role}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {user?.name} ({user?.email}) • Slug:{" "}
            <code className="font-mono">{merchant?.slug}</code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/checkout"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t.nav.checkout}
          </Link>
        </div>
      </div>

      {bannerMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200">
          {bannerMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white/80 p-1.5 dark:border-slate-800 dark:bg-slate-950/80">
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              data-testid={`tab-${item.id}`}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                active
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW TAB */}
      {tab === "overview" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                label: t.dashboard.kpis.grossVolume,
                value: formatMoney(kpis.grossVolumeMinor, "USD"),
                sub: `${kpis.totalTransactions} tx`,
              },
              {
                label: t.dashboard.kpis.netVolume,
                value: formatMoney(kpis.netVolumeMinor, "USD"),
                sub: `Fees: ${formatMoney(kpis.totalFeesMinor, "USD")}`,
              },
              {
                label: t.dashboard.kpis.approvalRate,
                value: `${kpis.approvalRate}%`,
                sub: `${t.dashboard.kpis.avgRisk}: ${kpis.avgRiskScore}/100`,
              },
              {
                label: t.dashboard.kpis.pendingBalance,
                value: formatMoney(kpis.pendingBalanceMinor, "USD"),
                sub: "In transit (T+1)",
                action: canMutateFinance && kpis.pendingBalanceMinor > 0,
              },
              {
                label: t.dashboard.kpis.availableBalance,
                value: formatMoney(kpis.availableBalanceMinor, "USD"),
                sub: "Settled sandbox funds",
              },
              {
                label: "Refunds & Disputes",
                value: formatMoney(kpis.totalRefundedMinor, "USD"),
                sub: `Disputes: ${kpis.disputedCount}`,
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-950/90"
              >
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {card.label}
                </p>
                <p className="mt-2 font-mono text-2xl font-extrabold text-slate-900 dark:text-white">
                  {card.value}
                </p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {card.sub}
                  </span>
                  {card.action && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleSettle}
                      className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {actionBusy ? t.dashboard.settling : t.dashboard.settleBtn}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TRANSACTIONS TAB */}
      {tab === "transactions" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className={selectedTx ? "lg:col-span-7" : "lg:col-span-12"}>
            <div className="rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-950/90">
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.dashboard.searchPlaceholder}
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="all">{t.dashboard.allStatuses}</option>
                  {[
                    "succeeded",
                    "authorized",
                    "captured",
                    "requires_3ds",
                    "declined",
                    "failed",
                    "voided",
                    "partially_refunded",
                    "refunded",
                    "disputed",
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={loadTransactions}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="py-2 pr-3">Ref</th>
                      <th className="py-2 pr-3">Amount</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Method</th>
                      <th className="py-2 pr-3">Risk</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {filteredTx.map((tx) => (
                      <tr
                        key={tx.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-900/60"
                      >
                        <td className="py-2.5 pr-3">
                          <p className="font-mono font-bold text-slate-900 dark:text-white">
                            {tx.reference}
                          </p>
                          <p className="text-[11px] text-slate-500">{tx.customerEmail}</p>
                        </td>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {formatMoney(tx.amountMinor, tx.currency)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <StatusBadge status={tx.status} />
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] uppercase text-slate-600 dark:text-slate-300">
                          {tx.paymentMethod
                            ? `${tx.paymentMethod.brand} •••• ${tx.paymentMethod.last4}`
                            : "—"}
                        </td>
                        <td className="py-2.5 pr-3 font-mono">
                          <span
                            className={
                              tx.riskScore >= 80
                                ? "font-bold text-rose-600"
                                : tx.riskScore >= 50
                                  ? "font-bold text-amber-600"
                                  : "text-emerald-600"
                            }
                          >
                            {tx.riskScore}/100
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => inspectTransaction(tx.id)}
                            data-testid={`inspect-${tx.reference}`}
                            className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                          >
                            {t.dashboard.inspect}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Transaction Inspector Panel */}
          {selectedTx && (
            <div className="lg:col-span-5" data-testid="tx-inspector">
              <div className="space-y-4 rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-sm dark:border-slate-800 dark:bg-slate-950/90">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-mono text-base font-bold text-slate-900 dark:text-white">
                      {selectedTx.transaction.reference}
                    </p>
                    <p className="text-xs text-slate-500">
                      {selectedTx.transaction.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedTx(null)}
                    className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={selectedTx.transaction.status} />
                  <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                    {formatMoney(
                      selectedTx.transaction.amountMinor,
                      selectedTx.transaction.currency
                    )}
                  </span>
                  {selectedTx.transaction.refundedAmountMinor > 0 && (
                    <span className="rounded bg-purple-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-purple-800 dark:bg-purple-500/20 dark:text-purple-200">
                      Refunded:{" "}
                      {formatMoney(
                        selectedTx.transaction.refundedAmountMinor,
                        selectedTx.transaction.currency
                      )}
                    </span>
                  )}
                </div>

                {/* State Machine Actions (RBAC protected) */}
                {canMutateFinance && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                    {selectedTx.transaction.status === "authorized" && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            runTxAction(selectedTx.transaction.id, "capture")
                          }
                          data-testid="action-capture"
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                        >
                          {t.dashboard.actions.capture}
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            runTxAction(selectedTx.transaction.id, "void")
                          }
                          data-testid="action-void"
                          className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
                        >
                          {t.dashboard.actions.void}
                        </button>
                      </div>
                    )}

                    {(selectedTx.transaction.status === "succeeded" ||
                      selectedTx.transaction.status === "captured" ||
                      selectedTx.transaction.status === "partially_refunded") && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={partialRefundInput}
                            onChange={(e) => setPartialRefundInput(e.target.value)}
                            data-testid="partial-refund-input"
                            className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              runTxAction(
                                selectedTx.transaction.id,
                                "refund-partial"
                              )
                            }
                            data-testid="action-refund-partial"
                            className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-700"
                          >
                            {t.dashboard.actions.refundPartial}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              runTxAction(selectedTx.transaction.id, "refund-full")
                            }
                            className="rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-700"
                          >
                            {t.dashboard.actions.refundFull}
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              runTxAction(selectedTx.transaction.id, "dispute")
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-orange-700"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {t.dashboard.actions.dispute}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <NetworkTraceVisualizer
                  steps={selectedTx.transaction.networkTraceJson}
                  title="Network Trace"
                />

                {/* State Transition Audit Timeline */}
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                    State Audit Trail
                  </h4>
                  <div className="space-y-1.5 text-xs">
                    {selectedTx.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/50"
                      >
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="font-bold text-indigo-700 dark:text-indigo-300">
                            {ev.fromStatus ?? "∅"} → {ev.toStatus}
                          </span>
                          <span className="text-slate-400">{ev.actorType}</span>
                        </div>
                        <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                          {ev.note}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PAYMENT LINKS TAB */}
      {tab === "links" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {canMutateFinance && (
            <form
              onSubmit={handleCreateLink}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-2xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-950/90"
            >
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {t.dashboard.createLinkTitle}
              </h2>
              <input
                type="text"
                required
                placeholder="Product / Plan title"
                value={newLinkTitle}
                onChange={(e) => setNewLinkTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <input
                type="text"
                placeholder="Description"
                value={newLinkDesc}
                onChange={(e) => setNewLinkDesc(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  step="0.01"
                  required
                  value={newLinkAmount}
                  onChange={(e) => setNewLinkAmount(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <select
                  value={newLinkCurrency}
                  onChange={(e) =>
                    setNewLinkCurrency(e.target.value as SupportedCurrency)
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={newLinkCapture}
                  onChange={(e) =>
                    setNewLinkCapture(e.target.value as "automatic" | "manual")
                  }
                  className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="automatic">Auto</option>
                  <option value="manual">2-Step</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700"
              >
                {t.dashboard.createLinkBtn}
              </button>
            </form>
          )}

          <div
            className={`space-y-3 ${canMutateFinance ? "lg:col-span-7" : "lg:col-span-12"}`}
          >
            {links.map((lk) => (
              <div
                key={lk.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 p-4 dark:border-slate-800 dark:bg-slate-950/90"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {lk.title}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatMoney(lk.amountMinor, lk.currency)} • {lk.captureMethod} •{" "}
                    <code className="font-mono">/checkout/{lk.slug}</code>
                  </p>
                </div>
                <Link
                  href={`/checkout/${lk.slug}`}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LEDGER TAB */}
      {tab === "ledger" && (
        <div className="rounded-2xl border border-slate-200 bg-white/95 p-5 shadow-2xs dark:border-slate-800 dark:bg-slate-950/90">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2
                className={`h-5 w-5 ${ledgerSummary.balanced ? "text-emerald-500" : "text-rose-500"}`}
              />
              <span className="text-sm font-bold text-slate-900 dark:text-white">
                {t.dashboard.ledgerBalanced}
              </span>
            </div>
            <div className="flex gap-4 font-mono text-xs">
              <span>Debits: {formatMoney(ledgerSummary.totalDebits, "USD")}</span>
              <span>Credits: {formatMoney(ledgerSummary.totalCredits, "USD")}</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Direction</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {ledgerEntries.map((e) => (
                  <tr key={e.id}>
                    <td className="py-2 pr-3 font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {e.account}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">
                      {e.entryType}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                          e.direction === "credit"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                        }`}
                      >
                        {e.direction === "credit" ? (
                          <ArrowDownLeft className="h-3 w-3" />
                        ) : (
                          <ArrowUpRight className="h-3 w-3" />
                        )}
                        {e.direction}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono font-bold">
                      {formatMoney(e.amountMinor, e.currency)}
                    </td>
                    <td className="py-2 text-slate-600 dark:text-slate-400">
                      {e.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DEVELOPERS & WEBHOOKS TAB */}
      {tab === "developers" && (
        <div className="space-y-6">
          {/* API Keys */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleCreateKey}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white/95 p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-950/90"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-indigo-600" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t.dashboard.createKeyTitle}
                </h2>
              </div>
              <input
                type="text"
                required
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <select
                value={newKeyType}
                onChange={(e) =>
                  setNewKeyType(e.target.value as "publishable" | "secret")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="secret">Secret Key (sk_test_)</option>
                <option value="publishable">Publishable Key (pk_test_)</option>
              </select>
              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                {t.dashboard.createKeyBtn}
              </button>

              {revealedKey && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
                  <p className="font-bold text-amber-900 dark:text-amber-200">
                    Copy now (shown once):
                  </p>
                  <code className="mt-1 block break-all font-mono text-[11px] text-slate-900 dark:text-white">
                    {revealedKey}
                  </code>
                </div>
              )}
            </form>

            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white/95 p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-950/90">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Active & Revoked API Keys
              </h3>
              {apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/60"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {k.name}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {k.keyPrefix} • {k.keyType}
                    </p>
                  </div>
                  {k.revokedAt ? (
                    <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                      REVOKED
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleRevokeKey(k.id)}
                      className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/30 dark:text-rose-300"
                    >
                      {t.dashboard.revoke}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Webhooks */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleRegisterWebhook}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white/95 p-5 lg:col-span-5 dark:border-slate-800 dark:bg-slate-950/90"
            >
              <div className="flex items-center gap-2">
                <Webhook className="h-4 w-4 text-indigo-600" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t.dashboard.registerWebhookTitle}
                </h2>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={whInternal}
                  onChange={(e) => setWhInternal(e.target.checked)}
                />
                {t.dashboard.internalSandboxOption}
              </label>

              {!whInternal && (
                <input
                  type="url"
                  required
                  placeholder="https://your-public-app.example.com/webhooks"
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                />
              )}

              <input
                type="text"
                placeholder="Description"
                value={whDesc}
                onChange={(e) => setWhDesc(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900"
              />

              <button
                type="submit"
                className="w-full rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                {t.dashboard.registerWebhookBtn}
              </button>

              {revealedWhSecret && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs dark:border-emerald-500/40 dark:bg-emerald-500/10">
                  <p className="font-bold">HMAC-SHA256 Signing Secret:</p>
                  <code className="mt-1 block break-all font-mono text-[11px]">
                    {revealedWhSecret}
                  </code>
                </div>
              )}

              <div className="pt-2">
                <p className="mb-1.5 text-[11px] font-bold uppercase text-slate-500">
                  Registered Endpoints ({whEndpoints.length})
                </p>
                <div className="space-y-1.5">
                  {whEndpoints.map((ep) => (
                    <div
                      key={ep.id}
                      className="rounded-lg bg-slate-50 p-2 font-mono text-[11px] dark:bg-slate-900"
                    >
                      <p className="truncate font-semibold">{ep.url}</p>
                      <p className="text-slate-500">{ep.secretPrefix}</p>
                    </div>
                  ))}
                </div>
              </div>
            </form>

            <div className="space-y-4 rounded-2xl border border-slate-200 bg-white/95 p-5 lg:col-span-7 dark:border-slate-800 dark:bg-slate-950/90">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Webhook Delivery Log (HMAC-SHA256 Signed)
              </h3>
              <div className="space-y-2">
                {whDeliveries.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Process a payment in Checkout to trigger signed webhook deliveries.
                  </p>
                ) : (
                  whDeliveries.slice(0, 10).map((d) => (
                    <div
                      key={d.id}
                      className="rounded-xl border border-slate-200/80 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-900/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                          {d.eventType}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                              d.status === "delivered"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                                : "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300"
                            }`}
                          >
                            {d.status.toUpperCase()} ({d.httpStatus ?? "ERR"})
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRetryDelivery(d.id)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold hover:bg-white dark:border-slate-700"
                          >
                            {t.dashboard.retry}
                          </button>
                        </div>
                      </div>
                      <p className="mt-1 truncate font-mono text-[10px] text-slate-500">
                        X-KoraPay-Signature: {d.signatureHeader}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {whInbox.length > 0 && (
                <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                  <h4 className="mb-2 text-xs font-bold uppercase text-emerald-700 dark:text-emerald-400">
                    Internal Sandbox Receiver Inbox ({whInbox.length})
                  </h4>
                  <div className="space-y-1.5">
                    {whInbox.slice(0, 5).map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between rounded-lg bg-emerald-50/70 px-3 py-2 font-mono text-[11px] dark:bg-emerald-500/10"
                      >
                        <span>{item.eventType}</span>
                        <span className="font-bold text-emerald-700 dark:text-emerald-300">
                          HMAC {item.signatureValid ? "VERIFIED" : "INVALID"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* REST API Idempotency cURL Reference */}
          <div className="rounded-2xl border border-slate-200 bg-slate-900 p-5 text-slate-100 dark:border-slate-800">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-300">
                <BookOpen className="h-4 w-4" />
                REST API Example with Idempotency-Key
              </span>
              <button
                type="button"
                onClick={() =>
                  navigator.clipboard?.writeText(
                    `curl -X POST ${window.location.origin}/api/payments -H "Authorization: Bearer sk_test_YOUR_KEY" -H "Idempotency-Key: order-1001" -H "Content-Type: application/json" -d '{"amountMinor":4900,"currency":"USD","methodType":"pse","customerEmail":"api@example.com","description":"API Order"}'`
                  )
                }
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] hover:bg-white/20"
              >
                <Copy className="h-3 w-3" />
                Copy cURL
              </button>
            </div>
            <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-emerald-300">
{`curl -X POST /api/payments \\
  -H "Authorization: Bearer sk_test_YOUR_SECRET_KEY" \\
  -H "Idempotency-Key: order-1001" \\
  -H "Content-Type: application/json" \\
  -d '{"amountMinor":4900,"currency":"USD","captureMethod":"automatic","methodType":"pse","customerEmail":"api@example.com","description":"API Sandbox Charge"}'`}
            </pre>
          </div>
        </div>
      )}

      {/* ADMIN TAB */}
      {tab === "admin" && user?.role === "admin" && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white/95 p-5 dark:border-slate-800 dark:bg-slate-950/90">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t.dashboard.adminTitle}
          </h2>
          <div className="space-y-4">
            {allMerchants.map((m, idx) => (
              <div
                key={m.id}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/60"
              >
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {m.name}
                    </p>
                    <p className="font-mono text-xs text-slate-500">{m.slug}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSaveAdminMerchant(m)}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                  >
                    {t.dashboard.saveConfig}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <label className="block">
                    <span className="text-slate-500">Fee % (bps)</span>
                    <input
                      type="number"
                      value={m.feePercentBps}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10) || 0;
                        setAllMerchants((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, feePercentBps: val } : item
                          )
                        );
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-500">Fixed Fee (minor)</span>
                    <input
                      type="number"
                      value={m.feeFixedMinor}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10) || 0;
                        setAllMerchants((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, feeFixedMinor: val } : item
                          )
                        );
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-500">Max Tx (minor)</span>
                    <input
                      type="number"
                      value={m.maxTxAmountMinor}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10) || 100;
                        setAllMerchants((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, maxTxAmountMinor: val } : item
                          )
                        );
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                  <label className="block">
                    <span className="text-slate-500">Velocity / hr</span>
                    <input
                      type="number"
                      value={m.velocityLimitPerHour}
                      onChange={(e) => {
                        const val = Number.parseInt(e.target.value, 10) || 1;
                        setAllMerchants((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, velocityLimitPerHour: val }
                              : item
                          )
                        );
                      }}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
