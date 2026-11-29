import { NextResponse } from "next/server";

import { safeCompare } from "@/lib/crypto";
import { getPrescription, lockDispensing } from "@/lib/store";
import type { Prescription } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Route context for Next.js 15 dynamic segments. */
interface Context {
  params: Promise<{ rxId: string }>;
}

/** Shape returned to every consumer of the verification payload. */
export interface VerifyPayload {
  valid: boolean;
  prescription: Prescription | null;
  reason?: string;
}

/**
 * Reads a prescription for verification.
 *
 * The `sig` query parameter must match the stored HMAC signature, compared in
 * constant time. An unsigned or mismatched request never receives the
 * prescription body.
 */
export async function GET(request: Request, context: Context) {
  const { rxId } = await context.params;
  const url = new URL(request.url);
  const sig = url.searchParams.get("sig") ?? "";

  const rx = getPrescription(rxId);
  if (!rx) {
    return NextResponse.json(
      { valid: false, prescription: null, reason: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!sig || !safeCompare(sig, rx.signature)) {
    return NextResponse.json(
      { valid: false, prescription: null, reason: "invalid_signature" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { valid: true, prescription: rx },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Confirms and locks dispensing.
 *
 * The flip ACTIVE -> DISPENSED happens atomically inside the store, so two
 * pharmacists tapping at the same time cannot both succeed. The lock
 * persists across reloads and is visible in every pane.
 */
export async function POST(_request: Request, context: Context) {
  const { rxId } = await context.params;

  const result = lockDispensing(rxId);

  if (!result.ok) {
    const status = result.reason === "not_found" ? 404 : 409;
    return NextResponse.json(
      {
        ok: false,
        reason: result.reason,
        prescription: result.prescription,
      },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { ok: true, prescription: result.prescription },
    { headers: { "Cache-Control": "no-store" } },
  );
}
