import { NextResponse } from "next/server";

import { buildPrescriptionPdf } from "@/lib/pdf";
import { getPrescription } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Route context for Next.js 15 dynamic segments. */
interface Context {
  params: Promise<{ rxId: string }>;
}

/**
 * Derives the public origin of the current request.
 *
 * The QR code must point at the host the doctor actually reached (LAN IP in a
 * clinic, localhost on a laptop, a tunnel URL in a demo), so the origin is
 * taken from the request headers rather than hard-coded.
 */
function deriveOrigin(request: Request): string {
  const url = new URL(request.url);

  // Prefer an explicitly forwarded host (reverse proxy / tunnel).
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto");

  if (forwardedHost) {
    const proto = forwardedProto?.split(",")[0]?.trim() || url.protocol.replace(":", "");
    return `${proto}://${forwardedHost.split(",")[0]?.trim()}`;
  }

  const host = request.headers.get("host");
  if (host) {
    const proto = forwardedProto?.split(",")[0]?.trim() || url.protocol.replace(":", "");
    return `${proto}://${host}`;
  }

  return url.origin;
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
