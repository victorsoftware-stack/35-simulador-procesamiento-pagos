import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb, schema } from "@/db";
import { CheckoutSimulator } from "@/components/CheckoutSimulator";
import type { SupportedCurrency } from "@/lib/payment-engine/ledger";

export const dynamic = "force-dynamic";

export default async function HostedPaymentLinkPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const db = getDb();

  const rows = await db
    .select({
      link: schema.paymentLinks,
      merchantName: schema.merchants.name,
    })
    .from(schema.paymentLinks)
    .innerJoin(
      schema.merchants,
      eq(schema.paymentLinks.merchantId, schema.merchants.id)
    )
    .where(eq(schema.paymentLinks.slug, slug))
    .limit(1);

  if (rows.length === 0 || !rows[0].link.active) {
    notFound();
  }

  const { link, merchantName } = rows[0];

  return (
    <CheckoutSimulator
      lockedLink={{
        slug: link.slug,
        title: link.title,
        description: link.description,
        amountMinor: link.amountMinor,
        currency: link.currency as SupportedCurrency,
        captureMethod: link.captureMethod as "automatic" | "manual",
        merchantName,
      }}
    />
  );
}
