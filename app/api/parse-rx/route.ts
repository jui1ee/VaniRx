import { NextResponse } from "next/server";

import { allBrands } from "@/lib/formulary.data";
import { parsePrescription, sanitizeTranscript, validateAndGroundClaudeOutput } from "@/lib/parser";
import type { ParsedPrescription } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Request body shape. */
interface ParseRequest {
  transcript?: string;
  patient_name?: string;
  age?: string;
  language?: string;
  phone?: string;
}

/** Anthropic model used for the optional fast path. */
const CLAUDE_MODEL = "claude-sonnet-4-20250514";

/**
 * Claude fast path.
 *
 * Claude is asked for JSON only, but its output is NEVER trusted: it is
 * re-validated and re-grounded against the offline formulary in code, and any
 * structural problem throws so the deterministic parser can take over.
 */
async function parseWithClaude(
  transcript: string,
  patientHint: string,
): Promise<ParsedPrescription> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("no anthropic key");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 2000,
      system:
        "You extract structured prescriptions from Indian doctors' dictation. " +
        "Respond with a single JSON object and nothing else.",
      messages: [
        {
          role: "user",
          content:
            `Extract the prescription from this dictated note.\n\n` +
            `Patient name hint: ${patientHint || "unknown"}\n` +
            `Note: ${transcript}\n\n` +
            `timing_grid is 3 integers [morning, afternoon, night], each 0 or 1.`,
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`anthropic status ${res.status}`);
  }

  const payload = (await res.json()) as {
    content?: { type: string; text?: string }[];
  };

  const text = payload.content?.find((c) => c.type === "text")?.text;
  if (!text) throw new Error("anthropic returned no text");

  // Claude sometimes wraps JSON in a code fence.
  const cleaned = text
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();

  const parsed = JSON.parse(cleaned);
  return validateAndGroundClaudeOutput(parsed, transcript, allBrands());
}

/**
 * Step 2 + Step 3: clean the transcript, then structure and ground it.
 */
export async function POST(request: Request) {
  let body: ParseRequest;
  try {
    body = (await request.json()) as ParseRequest;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const rawTranscript = (body.transcript ?? "").trim();
  if (!rawTranscript) {
    return NextResponse.json({ error: "empty_transcript" }, { status: 400 });
  }

  // Step 2: clean transcript (self-corrections + fillers).
  const cleaned = sanitizeTranscript(rawTranscript);

  if (!cleaned) {
    return NextResponse.json(
      { error: "empty_after_cleaning", detail: "Audio unclear — hold mic closer and repeat medicine names." },
      { status: 400 },
    );
  }

  const formulary = allBrands();

  // Step 3: optional Claude fast path, always validated in code.
  let result: ParsedPrescription;
  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    try {
      result = await parseWithClaude(cleaned, body.patient_name ?? "");
    } catch (err) {
      // Claude failed or produced invalid output: fall back cleanly.
      result = parsePrescription(cleaned, formulary, body.patient_name ?? "");
      result.fell_back = true;
      result.warnings = [
        ...(result.warnings ?? []),
        `Claude fast path unavailable (${(err as Error).message}); used local deterministic parser.`,
      ];
    }
  } else {
    result = parsePrescription(cleaned, formulary, body.patient_name ?? "");
  }

  return NextResponse.json(
    {
      prescription: result,
      cleaned_transcript: cleaned,
      raw_transcript: rawTranscript,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
