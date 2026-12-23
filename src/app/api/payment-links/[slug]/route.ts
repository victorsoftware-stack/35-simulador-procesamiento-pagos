import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";

export async function GET(
  _req: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const db = getDb();

  const rows = await db
    .select({
      link: schema.paymentLinks,
      merchantName: schema.merchants.name,
      merchantSlug: schema.merchants.slug,
    })
    .from(schema.paymentLinks)
    .innerJoin(
      schema.merchants,
      eq(schema.paymentLinks.merchantId, schema.merchants.id)
    )
    .where(eq(schema.paymentLinks.slug, slug))
    .limit(1);

  if (rows.length === 0) {
    return NextResponse.json({ error: "Payment link not found" }, { status: 404 });
  }

  return NextResponse.json({
    link: rows[0].link,
    merchant: {
      name: rows[0].merchantName,
      slug: rows[0].merchantSlug,
    },
  });
}
