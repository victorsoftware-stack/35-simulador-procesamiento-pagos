import "dotenv/config";
import { eq } from "drizzle-orm";
import { getDb, closeDb, schema } from "./index";
import {
  generateApiKey,
  generateId,
  generateWebhookSecret,
  hashPassword,
} from "@/lib/security/crypto";
import {
  buildCaptureLedgerEntries,
  buildRefundLedgerEntries,
  calculateGatewayFee,
} from "@/lib/payment-engine/ledger";

export async function seedDatabase() {
  const db = getDb();

  // Check if primary demo merchant already exists
  const existing = await db
    .select()
    .from(schema.merchants)
    .where(eq(schema.merchants.slug, "acme-demo"))
    .limit(1);

  if (existing.length > 0) {
    console.log("Seed data already present (acme-demo). Skipping duplicate seed.");
    return;
  }

  console.log("Seeding KoraPay Sandbox database...");

  const acmeId = "mrc_acme_demo_001";
  const novaId = "mrc_novashop_002";

  await db.insert(schema.merchants).values([
    {
      id: acmeId,
      name: "Acme Fintech Demo",
      slug: "acme-demo",
      defaultCurrency: "USD",
      feePercentBps: 290,
      feeFixedMinor: 30,
      pendingBalanceMinor: 14488,
      availableBalanceMinor: 42500,
      maxTxAmountMinor: 5000000,
      velocityLimitPerHour: 25,
    },
    {
      id: novaId,
      name: "NovaShop LATAM",
      slug: "novashop-latam",
      defaultCurrency: "USD",
      feePercentBps: 310,
      feeFixedMinor: 30,
      pendingBalanceMinor: 5000,
      availableBalanceMinor: 12000,
      maxTxAmountMinor: 2500000,
      velocityLimitPerHour: 15,
    },
  ]);

  const demoPasswordHash = await hashPassword("Sandbox123!");

  await db.insert(schema.users).values([
    {
      id: "usr_admin_001",
      email: "admin@korapay.dev",
      name: "Elena Vance (Platform Admin)",
      passwordHash: demoPasswordHash,
      role: "admin",
      merchantId: acmeId,
    },
    {
      id: "usr_merchant_001",
      email: "merchant@korapay.dev",
      name: "Carlos Mendoza (Acme Merchant)",
      passwordHash: demoPasswordHash,
      role: "merchant",
      merchantId: acmeId,
    },
    {
      id: "usr_dev_001",
      email: "dev@korapay.dev",
      name: "Sofia Chen (Integrator Dev)",
      passwordHash: demoPasswordHash,
      role: "developer",
      merchantId: acmeId,
    },
    {
      id: "usr_other_002",
      email: "other@novashop.dev",
      name: "Mateo Silva (NovaShop)",
      passwordHash: demoPasswordHash,
      role: "merchant",
      merchantId: novaId,
    },
  ]);

  const pubKey = generateApiKey("publishable");
  const secKey = generateApiKey("secret");

  await db.insert(schema.apiKeys).values([
    {
      id: generateId("key"),
      merchantId: acmeId,
      name: "Default Sandbox Publishable Key",
      keyType: "publishable",
      keyPrefix: pubKey.keyPrefix,
      keyHash: pubKey.keyHash,
    },
    {
      id: generateId("key"),
      merchantId: acmeId,
      name: "Default Sandbox Secret Key",
      keyType: "secret",
      keyPrefix: secKey.keyPrefix,
      keyHash: secKey.keyHash,
    },
  ]);

  await db.insert(schema.paymentLinks).values([
    {
      id: "pl_pro_plan_usd",
      merchantId: acmeId,
      slug: "pro-plan-usd",
      title: "SaaS Pro Subscription (Sandbox)",
      description: "Monthly developer sandbox license — auto-capture",
      amountMinor: 4900,
      currency: "USD",
      captureMethod: "automatic",
      reusable: true,
      active: true,
    },
    {
      id: "pl_hotel_auth_usd",
      merchantId: acmeId,
      slug: "hotel-hold-auth",
      title: "Hotel Reservation Hold (2-Step Auth)",
      description: "Manual authorization hold — capture later from dashboard",
      amountMinor: 18500,
      currency: "USD",
      captureMethod: "manual",
      reusable: true,
      active: true,
    },
    {
      id: "pl_curso_cop",
      merchantId: acmeId,
      slug: "curso-fintech-cop",
      title: "Bootcamp Arquitectura Fintech (COP)",
      description: "Pago de prueba en pesos colombianos",
      amountMinor: 15000000,
      currency: "COP",
      captureMethod: "automatic",
      reusable: true,
      active: true,
    },
  ]);

  const whSecret = generateWebhookSecret();
  await db.insert(schema.webhookEndpoints).values({
    id: "wh_internal_acme",
    merchantId: acmeId,
    url: "sandbox://internal-webhook-receiver",
    isInternalSandbox: true,
    description: "KoraPay Built-in Sandbox Webhook Inspector",
    signingSecret: whSecret.secret,
    secretPrefix: whSecret.prefix,
    eventsJson: ["*"],
    active: true,
  });

  // Seed sample tokenized methods (ONLY brand + last4, zero PAN/CVV)
  const pmVisa = "pm_seed_visa_4242";
  const pmMc = "pm_seed_mc_4444";
  const pmNsf = "pm_seed_visa_9995";
  const pmPse = "pm_seed_pse_001";

  await db.insert(schema.paymentMethodTokens).values([
    {
      id: pmVisa,
      merchantId: acmeId,
      type: "card",
      brand: "visa",
      last4: "4242",
      expMonth: 12,
      expYear: 2029,
      holderName: "Ana Torres",
    },
    {
      id: pmMc,
      merchantId: acmeId,
      type: "card",
      brand: "mastercard",
      last4: "4444",
      expMonth: 10,
      expYear: 2029,
      holderName: "Luis Ramirez",
    },
    {
      id: pmNsf,
      merchantId: acmeId,
      type: "card",
      brand: "visa",
      last4: "9995",
      expMonth: 8,
      expYear: 2029,
      holderName: "Test Declined",
    },
    {
      id: pmPse,
      merchantId: acmeId,
      type: "pse",
      brand: "pse",
      last4: "PSE1",
      holderName: "Camila Vega",
      bankName: "Bancolombia Sandbox",
    },
  ]);

  const now = Date.now();
  const fee1 = calculateGatewayFee({
    amountMinor: 9900,
    currency: "USD",
    feePercentBps: 290,
    feeFixedMinor: 30,
  });
  const fee2 = calculateGatewayFee({
    amountMinor: 7500,
    currency: "USD",
    feePercentBps: 290,
    feeFixedMinor: 30,
  });

  await db.insert(schema.transactions).values([
    {
      id: "tx_seed_succeeded_01",
      reference: "KP-SEED-0001",
      merchantId: acmeId,
      paymentMethodTokenId: pmVisa,
      amountMinor: 9900,
      capturedAmountMinor: 9900,
      refundedAmountMinor: 0,
      feeMinor: fee1.feeMinor,
      netAmountMinor: fee1.netMinor,
      currency: "USD",
      captureMethod: "automatic",
      status: "succeeded",
      riskScore: 8,
      riskFlagsJson: [],
      networkTraceJson: [
        {
          hop: "1. Client Tokenization",
          actor: "client",
          status: "ok",
          latencyMs: 16,
          code: "TOK_OK",
          detail: "Card tokenized (VISA) — PAN & CVV discarded",
          timestamp: new Date(now - 3600000).toISOString(),
        },
        {
          hop: "6. Issuing Bank Decision",
          actor: "issuer",
          status: "ok",
          latencyMs: 104,
          code: "ISO_00",
          detail: "Approved and settled by issuer bank (ISO 00)",
          timestamp: new Date(now - 3599800).toISOString(),
        },
      ],
      customerEmail: "ana.torres@example.com",
      description: "Enterprise API License",
      createdAt: new Date(now - 3600000 * 6),
    },
    {
      id: "tx_seed_authorized_02",
      reference: "KP-SEED-0002",
      merchantId: acmeId,
      paymentMethodTokenId: pmMc,
      amountMinor: 18500,
      capturedAmountMinor: 0,
      refundedAmountMinor: 0,
      feeMinor: 0,
      netAmountMinor: 0,
      currency: "USD",
      captureMethod: "manual",
      status: "authorized",
      riskScore: 14,
      riskFlagsJson: [],
      networkTraceJson: [
        {
          hop: "6. Issuing Bank Decision",
          actor: "issuer",
          status: "ok",
          latencyMs: 118,
          code: "ISO_00",
          detail: "Funds reserved (Authorized) awaiting merchant capture (ISO 00)",
          timestamp: new Date(now - 3600000 * 3).toISOString(),
        },
      ],
      customerEmail: "luis.ramirez@example.com",
      description: "Hotel Reservation Hold (2-Step Auth)",
      createdAt: new Date(now - 3600000 * 3),
    },
    {
      id: "tx_seed_partref_03",
      reference: "KP-SEED-0003",
      merchantId: acmeId,
      paymentMethodTokenId: pmPse,
      amountMinor: 7500,
      capturedAmountMinor: 7500,
      refundedAmountMinor: 2500,
      feeMinor: fee2.feeMinor,
      netAmountMinor: fee2.netMinor,
      currency: "USD",
      captureMethod: "automatic",
      status: "partially_refunded",
      riskScore: 10,
      riskFlagsJson: [],
      networkTraceJson: [],
      customerEmail: "camila.vega@example.com",
      description: "Cloud Credits Bundle",
      createdAt: new Date(now - 3600000 * 12),
    },
    {
      id: "tx_seed_declined_04",
      reference: "KP-SEED-0004",
      merchantId: acmeId,
      paymentMethodTokenId: pmNsf,
      amountMinor: 12000,
      capturedAmountMinor: 0,
      refundedAmountMinor: 0,
      feeMinor: 0,
      netAmountMinor: 0,
      currency: "USD",
      captureMethod: "automatic",
      status: "declined",
      declineCode: "insufficient_funds",
      declineReason: "Insufficient funds in issuing account (ISO 51)",
      riskScore: 22,
      riskFlagsJson: [],
      networkTraceJson: [],
      customerEmail: "declined.user@example.com",
      description: "Annual Plan Attempt",
      createdAt: new Date(now - 3600000 * 2),
    },
  ]);

  await db.insert(schema.transactionEvents).values([
    {
      id: generateId("evt"),
      transactionId: "tx_seed_succeeded_01",
      fromStatus: null,
      toStatus: "created",
      actorType: "customer",
      note: "Payment initialized (VISA •••• 4242)",
    },
    {
      id: generateId("evt"),
      transactionId: "tx_seed_succeeded_01",
      fromStatus: "created",
      toStatus: "succeeded",
      actorType: "system",
      note: "Approved and captured automatically",
    },
    {
      id: generateId("evt"),
      transactionId: "tx_seed_authorized_02",
      fromStatus: "created",
      toStatus: "authorized",
      actorType: "system",
      note: "Funds reserved, awaiting merchant capture",
    },
    {
      id: generateId("evt"),
      transactionId: "tx_seed_declined_04",
      fromStatus: "created",
      toStatus: "declined",
      actorType: "system",
      note: "Insufficient funds in issuing account (ISO 51)",
    },
  ]);

  const refId = "ref_seed_001";
  await db.insert(schema.refunds).values({
    id: refId,
    transactionId: "tx_seed_partref_03",
    merchantId: acmeId,
    amountMinor: 2500,
    reason: "partial_credit_adjustment",
    status: "succeeded",
  });

  const ledger1 = buildCaptureLedgerEntries("KP-SEED-0001", fee1);
  const ledger2 = buildCaptureLedgerEntries("KP-SEED-0003", fee2);
  const ledgerRef = buildRefundLedgerEntries("KP-SEED-0003", 2500, "merchant_available");

  await db.insert(schema.ledgerEntries).values([
    ...ledger1.map((d) => ({
      id: generateId("ldg"),
      merchantId: acmeId,
      transactionId: "tx_seed_succeeded_01",
      entryType: d.entryType,
      account: d.account,
      direction: d.direction,
      amountMinor: d.amountMinor,
      currency: "USD",
      description: d.description,
    })),
    ...ledger2.map((d) => ({
      id: generateId("ldg"),
      merchantId: acmeId,
      transactionId: "tx_seed_partref_03",
      entryType: d.entryType,
      account: d.account,
      direction: d.direction,
      amountMinor: d.amountMinor,
      currency: "USD",
      description: d.description,
    })),
    ...ledgerRef.map((d) => ({
      id: generateId("ldg"),
      merchantId: acmeId,
      transactionId: "tx_seed_partref_03",
      refundId: refId,
      entryType: d.entryType,
      account: d.account,
      direction: d.direction,
      amountMinor: d.amountMinor,
      currency: "USD",
      description: d.description,
    })),
  ]);

  console.log("KoraPay Sandbox seed complete!");
}

if (require.main === module) {
  seedDatabase()
    .then(() => closeDb())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}
