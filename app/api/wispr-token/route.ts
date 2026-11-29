import { NextResponse } from "next/server";

import { topBrands } from "@/lib/formulary.data";

export const dynamic = "force-dynamic";

/**
 * Mints a short-lived Wispr Flow client token.
 *
 * The `WISPR_API_KEY` never leaves the server: this route exchanges it for a
 * short-lived client token that the browser can use directly on the Wispr
 * WebSocket. When no key is configured the route reports that fact so the
 * client falls back to the browser Web Speech API instead of guessing.
 */

/** Clinical phrases that are commonly mis-transcribed. */
const CLINICAL_PHRASES = [
  "subah-shaam",
  "khali pet",
  "jevnanantar",
  "jevnaadhi",
  "khane ke baad",
  "sone se pehle",
  "teen din",
  "paanch din",
  "roz subah",
  "ek baar",
];

/** Handles the token exchange. */
export async function POST() {
  const apiKey = process.env.WISPR_API_KEY?.trim();

  if (!apiKey) {
    return NextResponse.json(
      { error: "wispr_not_configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const res = await fetch("https://platform-api.wisprflow.ai/api/v1/dash/client_token", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        // Short-lived: the browser only needs it for the length of a session.
        ttl_seconds: 300,
      }),
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: "wispr_token_failed", status: res.status },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    const payload = (await res.json()) as { token?: string; client_token?: string };
    const token = payload.token ?? payload.client_token;

    if (!token) {
      return NextResponse.json(
        { error: "wispr_token_missing" },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(
      {
        token,
        // The speech dictionary: top formulary brands + clinical phrases.
        dictionary: [...topBrands(100), ...CLINICAL_PHRASES],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json(
      { error: "wispr_token_error", detail: (err as Error).message },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
