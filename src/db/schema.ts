import {
  pgTable,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const merchants = pgTable("merchants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  defaultCurrency: text("default_currency").notNull().default("USD"),
  // Fee in basis points (e.g., 290 = 2.90%)
  feePercentBps: integer("fee_percent_bps").notNull().default(290),
  // Fixed fee in minor units (e.g., 30 = $0.30 USD)
  feeFixedMinor: integer("fee_fixed_minor").notNull().default(30),
  pendingBalanceMinor: bigint("pending_balance_minor", { mode: "number" })
    .notNull()
    .default(0),
  availableBalanceMinor: bigint("available_balance_minor", { mode: "number" })
    .notNull()
    .default(0),
  maxTxAmountMinor: bigint("max_tx_amount_minor", { mode: "number" })
    .notNull()
    .default(5000000), // $50,000.00 default cap
  velocityLimitPerHour: integer("velocity_limit_per_hour").notNull().default(20),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("merchant"), // 'admin' | 'merchant' | 'developer'
    merchantId: text("merchant_id").references(() => merchants.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("users_merchant_idx").on(table.merchantId)]
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("sessions_user_idx").on(table.userId)]
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyType: text("key_type").notNull(), // 'publishable' | 'secret'
    keyPrefix: text("key_prefix").notNull(), // e.g., pk_test_9a8b... or sk_test_4f2c...
    keyHash: text("key_hash").notNull().unique(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("api_keys_merchant_idx").on(table.merchantId)]
);

export const paymentLinks = pgTable(
  "payment_links",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    captureMethod: text("capture_method").notNull().default("automatic"), // 'automatic' | 'manual'
    reusable: boolean("reusable").notNull().default(true),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("payment_links_merchant_idx").on(table.merchantId)]
);

// PCI-DSS Style Minimization: NEVER stores PAN or CVV — only brand, last4, expiry, holder/bank metadata
export const paymentMethodTokens = pgTable(
  "payment_method_tokens",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // 'card' | 'pse' | 'qr_wallet'
    brand: text("brand").notNull(), // 'visa' | 'mastercard' | 'amex' | 'discover' | 'pse' | 'qr_wallet'
    last4: text("last4").notNull(),
    expMonth: integer("exp_month"),
    expYear: integer("exp_year"),
    holderName: text("holder_name").notNull(),
    bankName: text("bank_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("pm_tokens_merchant_idx").on(table.merchantId)]
);

export interface NetworkTraceStep {
  hop: string;
  actor: "client" | "gateway" | "antifraud" | "acquirer" | "network" | "issuer";
  status: "ok" | "warn" | "error";
  latencyMs: number;
  code: string;
  detail: string;
  timestamp: string;
}

export const transactions = pgTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    paymentLinkId: text("payment_link_id").references(() => paymentLinks.id, {
      onDelete: "set null",
    }),
    paymentMethodTokenId: text("payment_method_token_id").references(
      () => paymentMethodTokens.id,
      { onDelete: "set null" }
    ),
    idempotencyKey: text("idempotency_key"),
    idempotencyPayloadHash: text("idempotency_payload_hash"),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    capturedAmountMinor: bigint("captured_amount_minor", { mode: "number" })
      .notNull()
      .default(0),
    refundedAmountMinor: bigint("refunded_amount_minor", { mode: "number" })
      .notNull()
      .default(0),
    feeMinor: bigint("fee_minor", { mode: "number" }).notNull().default(0),
    netAmountMinor: bigint("net_amount_minor", { mode: "number" })
      .notNull()
      .default(0),
    currency: text("currency").notNull().default("USD"),
    captureMethod: text("capture_method").notNull().default("automatic"),
    status: text("status").notNull().default("created"),
    // created | pending | requires_3ds | authorized | captured | succeeded | declined | failed | voided | refunded | partially_refunded | disputed
    declineCode: text("decline_code"),
    declineReason: text("decline_reason"),
    riskScore: integer("risk_score").notNull().default(0),
    riskFlagsJson: jsonb("risk_flags_json").$type<string[]>().notNull().default([]),
    networkTraceJson: jsonb("network_trace_json")
      .$type<NetworkTraceStep[]>()
      .notNull()
      .default([]),
    customerEmail: text("customer_email").notNull().default(""),
    description: text("description").notNull().default(""),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("tx_merchant_created_idx").on(table.merchantId, table.createdAt),
    index("tx_merchant_status_idx").on(table.merchantId, table.status),
    index("tx_reference_idx").on(table.reference),
    uniqueIndex("tx_merchant_idempotency_uidx")
      .on(table.merchantId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ]
);

export const transactionEvents = pgTable(
  "transaction_events",
  {
    id: text("id").primaryKey(),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    actorType: text("actor_type").notNull(), // 'system' | 'customer' | 'merchant' | 'admin' | 'api'
    actorId: text("actor_id"),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("tx_events_tx_idx").on(table.transactionId)]
);

export const threeDsChallenges = pgTable(
  "three_ds_challenges",
  {
    id: text("id").primaryKey(),
    transactionId: text("transaction_id")
      .notNull()
      .unique()
      .references(() => transactions.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("pending"), // 'pending' | 'authenticated' | 'failed' | 'cancelled' | 'expired'
    expectedOtpHash: text("expected_otp_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("threeds_tx_idx").on(table.transactionId)]
);

export const refunds = pgTable(
  "refunds",
  {
    id: text("id").primaryKey(),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    reason: text("reason").notNull().default("requested_by_customer"),
    status: text("status").notNull().default("succeeded"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("refunds_tx_idx").on(table.transactionId),
    index("refunds_merchant_idx").on(table.merchantId),
  ]
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id").references(() => transactions.id, {
      onDelete: "set null",
    }),
    refundId: text("refund_id").references(() => refunds.id, {
      onDelete: "set null",
    }),
    entryType: text("entry_type").notNull(),
    // charge_gross | gateway_fee | merchant_net_pending | settlement_debit_pending | settlement_credit_available | refund_merchant | refund_clearing | dispute_hold
    account: text("account").notNull(),
    // customer_clearing | gateway_fees | merchant_pending | merchant_available | dispute_reserve
    direction: text("direction").notNull(), // 'credit' | 'debit'
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("USD"),
    description: text("description").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("ledger_merchant_created_idx").on(table.merchantId, table.createdAt),
    index("ledger_tx_idx").on(table.transactionId),
  ]
);

export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    isInternalSandbox: boolean("is_internal_sandbox").notNull().default(false),
    description: text("description").notNull().default(""),
    signingSecret: text("signing_secret").notNull(),
    secretPrefix: text("secret_prefix").notNull(),
    eventsJson: jsonb("events_json").$type<string[]>().notNull().default(["*"]),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("webhooks_merchant_idx").on(table.merchantId)]
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    webhookEndpointId: text("webhook_endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    merchantId: text("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id").references(() => transactions.id, {
      onDelete: "set null",
    }),
    eventType: text("event_type").notNull(),
    payloadJson: jsonb("payload_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    signatureHeader: text("signature_header").notNull(),
    status: text("status").notNull().default("pending"), // 'pending' | 'delivered' | 'failed'
    httpStatus: integer("http_status"),
    responseBody: text("response_body"),
    attempts: integer("attempts").notNull().default(0),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("wh_deliveries_merchant_idx").on(table.merchantId, table.createdAt),
    index("wh_deliveries_endpoint_idx").on(table.webhookEndpointId),
  ]
);

export const sandboxWebhookInbox = pgTable(
  "sandbox_webhook_inbox",
  {
    id: text("id").primaryKey(),
    merchantId: text("merchant_id").references(() => merchants.id, {
      onDelete: "cascade",
    }),
    eventType: text("event_type").notNull(),
    signatureHeader: text("signature_header").notNull(),
    signatureValid: boolean("signature_valid").notNull().default(false),
    payloadJson: jsonb("payload_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("wh_inbox_merchant_idx").on(table.merchantId, table.receivedAt)]
);
