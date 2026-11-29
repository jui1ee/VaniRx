/**
 * Builds `data/indian_formulary.json` from the A-Z Medicine Dataset of India.
 *
 *   npx tsx scripts/build-formulary.ts
 *
 * Source dataset:
 *   "A-Z Medicine Dataset of India" by Shudhanshu Singh (Kaggle),
 *   mirrored verbatim at:
 *   https://github.com/BahaaMohammedElkady/A_Z_medicines_dataset_of_India
 *   -> Datasets/A_Z_medicines_dataset_of_India.csv  (31,807,827 bytes,
 *      253,973 rows, identical to the Kaggle release)
 *   Licence: CC BY-SA 4.0
 *
 * The script is idempotent and never runs at app runtime — the produced JSON is
 * committed so the Docker image never needs the network.
 *
 * Normalisation helpers are imported from `lib/formulary.ts` so the committed
 * JSON and the runtime matcher can never drift apart.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  cleanDisplayName,
  detectForm,
  inferScheduleClass,
  normalizeBrand,
  splitComposition,
} from "../lib/formulary";
import type { FormularyEntry } from "../lib/types";

/** Canonical CSV source URL (GitHub mirror of the Kaggle release). */
const SOURCE_URL =
  "https://raw.githubusercontent.com/BahaaMohammedElkady/A_Z_medicines_dataset_of_India/main/Datasets/A_Z_medicines_dataset_of_India.csv";

/** Where the raw CSV is cached. */
const SOURCE_DIR = resolve(process.cwd(), "data", "source");
const SOURCE_CSV = join(SOURCE_DIR, "A_Z_medicines_dataset_of_India.csv");

/** Where the built formulary is written. */
const OUTPUT = resolve(process.cwd(), "data", "indian_formulary.json");

/** Minimum brands in the final file. */
const MIN_BRANDS = 500;
/** Maximum brands in the final file (keeps the JSON lightweight). */
const MAX_BRANDS = 800;

/** Brands that must always be present, whatever the ranking says. */
const MUST_INCLUDE = [
  "Dolo 500",
  "Dolo 650",
  "Pan-D",
  "Azithral 250",
  "Azithral 500",
  "Augmentin 625",
  "Cetirizine 10",
];

/** The single mocked Schedule X entry, clearly flagged. */
const MOCK_SCHEDULE_X: FormularyEntry = {
  brand_name: "Zolpidem-X 10",
  normalized_name: "zolpidem-x 10",
  generic_name: "Zolpidem",
  strength: "10 mg",
  manufacturer: "VaniRx Synthetic Entry (mock)",
  form: "Tablet",
  schedule_class: "Schedule X",
  mock: true,
};

/** A single parsed CSV row. */
interface RawRow {
  name: string;
  manufacturer: string;
  composition: string;
  price: number;
  discontinued: boolean;
}

/** Minimal RFC-4180 CSV parser (handles quoted fields with embedded commas). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Downloads the CSV if it is not already cached. */
async function ensureSourceCsv(): Promise<string> {
  if (existsSync(SOURCE_CSV)) {
    console.log(`[formulary] using cached source: ${SOURCE_CSV}`);
    return readFileSync(SOURCE_CSV, "utf8");
  }

  console.log("[formulary] downloading source CSV …");
  const res = await fetch(SOURCE_URL);
  if (!res.ok) {
    throw new Error(`Download failed: ${res.status} ${res.statusText}`);
  }
  const text = await res.text();
  if (!existsSync(SOURCE_DIR)) mkdirSync(SOURCE_DIR, { recursive: true });
  writeFileSync(SOURCE_CSV, text, "utf8");
  console.log(`[formulary] saved ${text.length} bytes to ${SOURCE_CSV}`);
  return text;
}

/**
 * Scores how "commonly prescribed" a brand looks.
 *
 * This is a heuristic over the dataset's own signals (brand recognition, pack
 * price, formulation) — it is NOT a clinical ranking. Its only job is to pick
 * a plausible 500-800 brand working set out of 253,973 rows.
 */
function commonalityScore(row: RawRow): number {
  const name = row.name.toLowerCase();
  let score = 0;

  // Well-known Indian brands that appear constantly in OPD.
  const tier1 = [
    "dolo", "pan-d", "pantop", "azithral", "augmentin", "cetirizine", "paracetamol",
    "amoxycillin", "azithromycin", "omeprazol", "pantoprazol", "cetirizine", "loratadine",
    "metformin", "atorvastatin", "amlodipine", "salbutamol", "ibuprofen", "crocin",
    "tylor", "taxim-o", "oflox", "zincovit", "shelcal", "calcium", "tonact", "allegra",
    "montair", "febuxostat", "telmisartan", "losar", "clavulanic", "ondansetron",
    "paracip", "taxim", "zithromax", "amoxil", "becosules", "ostocalcium",
    "povidone", "betadine", "moxicip", "combiflam", "zerodol", "flexonil",
    "diclonac", "vicks", "halls", "strepsils", "lizol", "candistan", "soframycin",
    "megacef", "cefixime", "levocetirizine", "gluconic", "storvas", "tenorel",
    "levocef", "mocecip", "zoxan", "nutrimox",
  ];
  for (const t of tier1) {
    if (name.startsWith(t) || name.includes(` ${t}`)) {
      score += 60;
      break;
    }
  }

  // Brand names with a strength number are what doctors actually dictate.
  if (/\d{2,4}\s*(mg|mcg|ml)/i.test(row.name)) score += 8;

  // Lower-priced, common-pack items skew towards high prescription volume.
  if (row.price > 0 && row.price < 150) score += 12;
  else if (row.price > 0 && row.price < 400) score += 5;

  // Discontinued products are rarely prescribed.
  if (row.discontinued) score -= 25;

  // Short brand names are usually the big brands; long ones are variants.
  if (row.name.split(/\s+/).length <= 3) score += 6;

  // Prefer rows we can actually show a composition for.
  if (row.composition && row.composition.length > 3) score += 10;

  // Big known manufacturers get a nudge.
  const mfr = row.manufacturer.toLowerCase();
  for (const big of [
    "cipla", "ranbaxy", "sun pharma", "glenmark", "mankind", "dr. reddy", "abbott",
    "alkem", "alembic", "gsk", "glaxo", "micro labs", "alkem laboratories",
  ]) {
    if (mfr.includes(big)) {
      score += 8;
      break;
    }
  }

  return score;
}

/** Builds the formulary from the CSV text. */
export function buildFormulary(csvText: string): FormularyEntry[] {
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw new Error("CSV has no data rows");

  const header = rows[0].map((h) => h.trim());
  const idx = {
    name: header.findIndex((h) => h.toLowerCase() === "name"),
    price: header.findIndex((h) => h.toLowerCase().startsWith("price")),
    discontinued: header.findIndex((h) => h.toLowerCase().includes("discontinued")),
    manufacturer: header.findIndex((h) => h.toLowerCase().includes("manufacturer")),
    comp1: header.findIndex((h) => h.toLowerCase().includes("composition1")),
    comp2: header.findIndex((h) => h.toLowerCase().includes("composition2")),
  };

  if (idx.name < 0) throw new Error("CSV has no 'name' column");

  const parsed: RawRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const name = (r[idx.name] ?? "").trim();
    if (!name) continue;

    const comp1 = idx.comp1 >= 0 ? (r[idx.comp1] ?? "") : "";
    const comp2 = idx.comp2 >= 0 ? (r[idx.comp2] ?? "") : "";
    const composition = [comp1.trim(), comp2.trim()].filter(Boolean).join(" + ");

    parsed.push({
      name,
      manufacturer: idx.manufacturer >= 0 ? (r[idx.manufacturer] ?? "").trim() : "",
      composition,
      price: idx.price >= 0 ? Number(String(r[idx.price]).replace(/[^\d.]/g, "")) || 0 : 0,
      discontinued:
        idx.discontinued >= 0 &&
        String(r[idx.discontinued] ?? "").trim().toUpperCase() === "TRUE",
    });
  }

  console.log(`[formulary] parsed ${parsed.length} rows from CSV`);

  const scored = parsed
    .map((row) => ({ row, score: commonalityScore(row) }))
    .sort((a, b) => b.score - a.score);

  const chosen: FormularyEntry[] = [];
  const seenNormalized = new Set<string>();

  const push = (row: RawRow) => {
    const display = cleanDisplayName(row.name);
    const normalized = normalizeBrand(display);
    if (!normalized || normalized.length < 3) return false;
    if (seenNormalized.has(normalized)) return false;

    const { generic_name, strength } = splitComposition(row.composition, display);
    if (!generic_name) return false;

    seenNormalized.add(normalized);
    chosen.push({
      brand_name: display,
      normalized_name: normalized,
      generic_name,
      strength,
      manufacturer: row.manufacturer,
      form: detectForm(row.name),
      schedule_class: inferScheduleClass(display, generic_name),
    });
    return true;
  };

  // 1) The guaranteed-inclusion brands first, so they survive the cap.
  for (const required of MUST_INCLUDE) {
    const needle = normalizeBrand(required);
    const hit =
      scored.find((s) => normalizeBrand(cleanDisplayName(s.row.name)) === needle) ??
      scored.find((s) => normalizeBrand(cleanDisplayName(s.row.name)).startsWith(needle));
    if (hit) {
      push(hit.row);
    } else {
      console.warn(`[formulary] WARN: required brand not found in CSV: ${required}`);
    }
  }

  // 2) Fill up to the cap with the highest-scoring remaining rows.
  for (const { row } of scored) {
    if (chosen.length >= MAX_BRANDS) break;
    push(row);
  }

  // 3) Always append the flagged mock Schedule X entry.
  chosen.push({ ...MOCK_SCHEDULE_X });

  console.log(`[formulary] built ${chosen.length} entries`);
  return chosen;
}

/** Entry point. */
async function main() {
  let csvText: string;
  try {
    csvText = await ensureSourceCsv();
  } catch (err) {
    console.error(`[formulary] FAILED to download source CSV: ${(err as Error).message}`);
    console.error("[formulary] Falling back to the curated 85+ brand list.");
    const { FALLBACK_FORMULARY } = await import("./fallback-formulary");
    writeFileSync(OUTPUT, JSON.stringify(FALLBACK_FORMULARY, null, 2), "utf8");
    console.log(`[formulary] wrote ${FALLBACK_FORMULARY.length} fallback entries`);
    return;
  }

  const formulary = buildFormulary(csvText);

  if (formulary.length < MIN_BRANDS) {
    console.warn(
      `[formulary] only ${formulary.length} entries (< ${MIN_BRANDS}); consider the curated fallback.`,
    );
  }

  writeFileSync(OUTPUT, JSON.stringify(formulary, null, 2), "utf8");
  console.log(`[formulary] wrote ${formulary.length} entries -> ${OUTPUT}`);

  // Report which required brands made it in.
  const names = new Set(formulary.map((f) => f.normalized_name));
  for (const req of MUST_INCLUDE) {
    const ok = names.has(normalizeBrand(req));
    console.log(`[formulary] ${ok ? "OK  " : "MISS"} ${req}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
