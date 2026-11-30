import { NextResponse } from "next/server";

import { allBrands } from "@/lib/formulary.data";
import { suggestBrands } from "@/lib/formulary";
import type { MedicineSuggestion } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Maximum suggestions returned in one response. */
const MAX_SUGGESTIONS = 10;

/**
 * Type-ahead medicine suggestions.
 *
 * The doctor types a brand name into the "Brand name" field and expects the
 * real Indian brands to appear as they type. Matching is fuzzy (prefix,
 * substring, trigram + Levenshtein, phonetic), so a half-typed or
 * misspelt name still finds the right drug.
 *
 * GET /api/suggest-medicines?q=dolo
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = url.searchParams.get("q") ?? "";

  if (!query.trim()) {
    return NextResponse.json(
      { suggestions: [] as MedicineSuggestion[] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const suggestions = suggestBrands(allBrands(), query, MAX_SUGGESTIONS);

  return NextResponse.json(
    { suggestions },
    { headers: { "Cache-Control": "no-store" } },
  );
}
