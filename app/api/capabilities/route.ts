import { NextResponse } from "next/server";

import { ensureSecret } from "@/lib/store";
import type { Capabilities } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Capability probe.
 *
 * The client calls this once on boot to learn which integrations are live.
 * Every keyed feature degrades to a keyless path when its key is absent, so
 * this endpoint never blocks the app — it only reports the truth.
 */
export async function GET() {
  const { generated } = ensureSecret();

  const wispr = Boolean(process.env.WISPR_API_KEY?.trim());
  const anthropic = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const whatsapp = Boolean(
    process.env.WHATSAPP_TOKEN?.trim() && process.env.WHATSAPP_PHONE_ID?.trim(),
  );

  const notes: Record<string, string> = {
    wispr: wispr
      ? "Wispr Flow streaming is enabled."
      : "Wispr API key not set — using local fallback (browser speech recognition).",
    anthropic: anthropic
      ? "Claude structured extraction is enabled as a fast path."
      : "Anthropic API key not set — using local fallback (deterministic parser).",
    whatsapp: whatsapp
      ? "Meta WhatsApp Cloud API delivery is enabled."
      : "WhatsApp token not set — using local fallback (simulator + wa.me deep link).",
    hmac: generated
      ? "HMAC secret generated and persisted at first boot."
      : "HMAC secret loaded from environment.",
  };

  const body: Capabilities = {
    wispr,
    anthropic,
    whatsapp,
    hmacGenerated: generated,
    notes,
  };

  return NextResponse.json(body, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
