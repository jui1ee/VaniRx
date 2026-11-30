import { NextResponse } from "next/server";

import { deriveOrigin } from "@/lib/origin";
import { buildPrescriptionPdf } from "@/lib/pdf";
import { getPrescription } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Route context for Next.js 15 dynamic segments. */
interface Context {
  params: Promise<{ rxId: string }>;
}

/**
 * Streams the A4 prescription PDF (pdf-lib), including the signature graphic
 * and a QR code linking to the verification page for this prescription.
 */
export async function GET(request: Request, context: Context) {
  const { rxId } = await context.params;

  const rx = getPrescription(rxId);
  if (!rx) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const origin = deriveOrigin(request);

  try {
    const pdf = await buildPrescriptionPdf(rx, origin);
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${rx.rx_id}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: "pdf_failed", detail: (err as Error).message },
      { status: 500 },
    );
  }
}
