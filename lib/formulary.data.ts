import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  normalizeBrand,
  seedFallbackFormulary,
  searchFormularyIn,
  type FormularySearchResult,
} from "./formulary";
import type { FormularyEntry } from "./types";

/**
 * Server-side formulary loader.
 *
 * This is the ONLY module that touches the filesystem. The runtime never hits
 * the network for drug lookups: it reads the committed
 * `data/indian_formulary.json` only, which keeps the zero-key boot promise
 * and makes the Docker image self-contained.
 *
 * Kept separate from `lib/formulary.ts` so the pure matching primitives can be
 * bundled into client components.
 */

const FORMULARY_PATH = join(process.cwd(), "data", "indian_formulary.json");

let cached: FormularyEntry[] | null = null;

/** Reads and caches the committed formulary JSON. */
export function loadFormulary(): FormularyEntry[] {
  if (cached) return cached;
  try {
    const raw = readFileSync(FORMULARY_PATH, "utf8");
    const parsed = JSON.parse(raw) as FormularyEntry[];
    cached = Array.isArray(parsed) ? parsed : [];
  } catch {
    // A missing/corrupt formulary must not crash the app: fall back to an
    // in-memory seed of the most common Indian brands so the flow still runs.
    cached = seedFallbackFormulary();
  }
  return cached;
}

/**
 * Finds the best formulary match for a dictated brand name and returns the
 * top-2 alternatives (excluding the best hit) for the amber "Verify Drug" chips.
 */
export function searchFormulary(brandName: string, limit = 2): FormularySearchResult {
  return searchFormularyIn(loadFormulary(), brandName, limit);
}

/** The top N brand names, used to seed the Wispr speech dictionary. */
export function topBrands(limit = 100): string[] {
  return loadFormulary()
    .filter((entry) => !entry.mock)
    .slice(0, limit)
    .map((entry) => entry.brand_name);
}

/** The full formulary, for the API and the Wispr dictionary. */
export function allBrands(): FormularyEntry[] {
  return loadFormulary().map((entry) => ({
    ...entry,
    normalized_name: entry.normalized_name || normalizeBrand(entry.brand_name),
  }));
}
