import type { FormularyEntry, ScheduleClass } from "./types";

/**
 * Offline formulary matching primitives.
 *
 * This module is deliberately PURE — it imports nothing from `node:*` — so it
 * can be bundled into client components. The filesystem-backed loader lives in
 * `lib/formulary.data.ts` (server only) and the parsed rows are passed in.
 *
 * The matching/normalisation helpers here are the single source of truth and
 * are also used by `scripts/build-formulary.ts`, so the committed JSON and the
 * runtime matcher can never drift apart.
 */

/** Form words stripped from a brand name to derive the matching key. */
export const FORM_WORDS = [
  "tablets", "tablet", "capsules", "capsule", "syrup", "syrups", "injection", "injections",
  "drops", "drop", "ointment", "cream", "gel", "lotion", "suspension", "powder", "sachet",
  "strip", "tab", "cap", "inj", "syr", "dpi",
];

/** Dose-form / release suffixes that trail the strength in raw CSV names. */
export const DOSE_SUFFIXES = [
  "duo", "dt", "pr", "er", "sr", "xr", "cd", "ds", "af", "qd", "once daily",
  "d/c", "forte", "plus", "max", "xl", "kid", "child", "adult",
];

/** Schedule class inferred from the brand name for rows the dataset cannot tell us. */
export const SCHEDULE_X_HINTS = [
  "zolpidem", "nitrazepam", "alprazolam", "bromazepam", "clonazepam", "lorazepam", "diazepam",
  "tapentadol", "tramadol", "fentanyl", "morphine", "carfentanil", "methylphenidate", "buprenorphine",
];

export const SCHEDULE_H1_HINTS = [
  "cetirizine", "loratadine", "desloratadine", "levocetirizine", "montelukast", "bilastine",
  "rupatadine", "ebastine", "fexofenadine", "hydroxyzine",
];

export const SCHEDULE_H_HINTS = [
  "metformin", "glimepiride", "gliclazide", "sitagliptin", "atorvastatin", "rosuvastatin",
  "amlodipine", "losartan", "telmisartan", "ramipril", "levothyroxine", "salbutamol", "budesonide",
  "formoterol", "prednisolone", "ibuprofen", "naproxen", "diclofenac", "azithromycin",
  "amoxicillin", "amoxycillin", "ciprofloxacin", "ofloxacin", "levofloxacin", "doxycycline",
  "clavulanic", "ondansetron", "pantoprazole", "omeprazole", "rabeprazole", "domperidone",
  "clopidogrel", "aspirin", "duloxetine", "sertraline", "fluoxetine", "escitalopram",
  "montelukast", "pantoprazol", "levocef", "taxim", "augmentin", "moxicip", "combiflam",
  "zerodol", "flexonil", "febuxostat", "levocetirizine", "storvas", "tenorel",
];

export const OTC_HINTS = [
  "paracetamol", "dolo", "crocin", "antacid", "oral rehydration", "calamine", "gluconic",
  "ascorbic", "ferrous sulphate", "folic acid", "zinc", "multivitamin", "vitamin",
  "loperamide", "antihistamine", "strepsils", "vicks",
];

/** Drops form words and lowercases a brand name to get its matching key. */
export function normalizeBrand(brand: string): string {
  let out = (brand ?? "").toLowerCase().trim().replace(/[()]/g, " ");
  let changed = true;
  while (changed) {
    changed = false;
    for (const word of FORM_WORDS) {
      const re = new RegExp(`(^|\\s)${word}(\\s|$)`, "g");
      if (re.test(out)) {
        out = out.replace(re, " ").replace(/\s+/g, " ").trim();
        changed = true;
      }
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Derives a clean display name from a raw dataset name.
 *
 *   "Dolo 650 Tablet"          -> "Dolo 650"
 *   "Augmentin 625 Duo Tablet" -> "Augmentin 625"
 *   "Azithral 250mg DT Tablet" -> "Azithral 250"
 *   "Pan-D Capsule PR"         -> "Pan-D"
 */
export function cleanDisplayName(name: string): string {
  let out = name.trim().replace(/\s+/g, " ");

  // Form words and dose-form suffixes can hide each other, so loop until stable.
  let changed = true;
  while (changed) {
    changed = false;

    for (const word of FORM_WORDS) {
      const re = new RegExp(`\\s+${word}$`, "i");
      if (re.test(out)) {
        out = out.replace(re, "").trim();
        changed = true;
      }
    }

    for (const suffix of DOSE_SUFFIXES) {
      const re = new RegExp(`\\s+${suffix.replace(/[/\\]/g, "\\$&")}$`, "i");
      if (re.test(out)) {
        out = out.replace(re, "").trim();
        changed = true;
      }
    }
  }

  // Keep the number, drop the unit: "250mg" -> "250", "10 mg" -> "10".
  out = out.replace(/\s*(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|iu|%)\s*$/i, " $1");

  return out.replace(/\s+/g, " ").trim();
}

/** Detects the dosage form from the ORIGINAL raw dataset name. */
export function detectForm(rawName: string): string {
  const n = rawName.toLowerCase();
  if (/\binjection\b|\binj\b|\bampoule\b|\bvial\b/.test(n)) return "Injection";
  if (/\bsyrup\b|\bsyr\b/.test(n)) return "Syrup";
  if (/\bsuspension\b/.test(n)) return "Suspension";
  if (/\bcapsule\b|\bcap\b/.test(n)) return "Capsule";
  if (/\bdrop\b|\bdrops\b|\beye\b/.test(n)) return "Drops";
  if (/\bointment\b/.test(n)) return "Ointment";
  if (/\bcream\b/.test(n)) return "Cream";
  if (/\bgel\b/.test(n)) return "Gel";
  if (/\blotion\b/.test(n)) return "Lotion";
  if (/\bpowder\b/.test(n)) return "Powder";
  if (/\bsachet\b|\bkit\b/.test(n)) return "Sachet";
  return "Tablet";
}

/** A salt parsed out of a composition cell. */
interface Salt {
  name: string;
  numeric: number;
  unit: string;
}

/** Parses "Amoxycillin (500mg)" into its parts. */
function parseSalt(raw: string): Salt | null {
  const text = raw.trim();
  if (!text) return null;

  const m = text.match(/([\d.]+)\s*(mg|mcg|g|ml|iu|%)/i);
  const numeric = m ? Number(m[1]) : 0;
  const unit = m ? m[2].toLowerCase() : "";

  let name = text;
  if (m) name = text.slice(0, m.index).trim();
  name = name
    .replace(/\b(tabs?|tablets?|caps?|capsules?|suspension|syp|syr|injection|inj|drop|drops|cream|gel|ointment|powder|sachet)\b/gi, "")
    .replace(/[()\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!name) return null;
  return { name, numeric, unit };
}

/** Formats a numeric strength as "650 mg". */
export function formatStrength(numeric: number, unit: string): string {
  if (!numeric) return "";
  return `${numeric} ${unit}`;
}

/**
 * Splits a composition cell into a generic name + strength.
 *
 * The dataset lists salts in an unreliable order (the Pan-D row lists
 * Domperidone before Pantoprazole), so the salt whose name best overlaps the
 * brand wins. When several salts sum to the brand's implied strength
 * (Augmentin 625 = Amoxycillin 500 + Clavulanic Acid 125) we report the sum.
 */
export function splitComposition(
  composition: string,
  brandName = "",
): { generic_name: string; strength: string } {
  const raw = (composition ?? "").trim();
  if (!raw) return { generic_name: "", strength: "" };

  const parts = raw
    .split(/[,+]| and /i)
    .map((p) => parseSalt(p))
    .filter((p): p is Salt => p !== null && p.name.length > 1);

  if (parts.length === 0) return { generic_name: "", strength: "" };

  const brandTokens = brandName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t));

  const scored = parts.map((salt) => {
    const saltLower = salt.name.toLowerCase();
    let score = 0;
    for (const token of brandTokens) {
      if (saltLower.includes(token)) score += 3;
      // Prefix overlap catches "Pan-D" -> "Pantoprazole".
      const prefix = token.slice(0, 4);
      if (prefix.length >= 3 && saltLower.startsWith(prefix)) score += 2;
    }
    return { salt, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const primary = scored[0].salt;

  const brandNumber = brandName.match(/(\d{2,4})/);
  const brandStrength = brandNumber ? Number(brandNumber[1]) : 0;

  let strength = "";
  if (parts.length > 1) {
    const total = parts.reduce((sum, p) => sum + p.numeric, 0);
    const allMg = parts.every((p) => p.unit === "mg");
    if (allMg && total > 0) strength = formatStrength(total, "mg");
  }
  if (!strength && primary.numeric > 0) {
    strength = formatStrength(primary.numeric, primary.unit);
  }

  return { generic_name: parts.map((p) => p.name).join(" + "), strength };
}

/**
 * Infers the schedule class from the brand + generic.
 *
 * Default is "H": most branded prescription medicines in India are Schedule H,
 * and wrongly calling something OTC is the more dangerous error.
 */
export function inferScheduleClass(
  brand: string,
  generic: string,
  explicit?: string,
): ScheduleClass {
  if (explicit) {
    const norm = explicit.trim().toUpperCase();
    if (norm === "X" || norm === "SCHEDULE X") return "Schedule X";
    if (norm === "H1") return "H1";
    if (norm === "H") return "H";
    if (norm === "OTC") return "OTC";
  }

  const hay = `${brand} ${generic}`.toLowerCase();
  if (SCHEDULE_X_HINTS.some((h) => hay.includes(h))) return "Schedule X";
  if (SCHEDULE_H1_HINTS.some((h) => hay.includes(h))) return "H1";
  if (SCHEDULE_H_HINTS.some((h) => hay.includes(h))) return "H";
  if (OTC_HINTS.some((h) => hay.includes(h))) return "OTC";
  return "H";
}

/** Character trigram set used for Jaccard similarity. */
function trigrams(value: string): Set<string> {
  const padded = `  ${value} `;
  const set = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

/** Trigram Jaccard similarity in [0, 1]. */
export function jaccard(a: string, b: string): number {
  const setA = trigrams(a);
  const setB = trigrams(b);
  if (setA.size === 0 && setB.size === 0) return a === b ? 1 : 0;
  let intersection = 0;
  for (const gram of setA) if (setB.has(gram)) intersection++;
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Classic Levenshtein edit distance. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[b.length];
}

/** Normalised Levenshtein similarity in [0, 1]. */
export function levenshteinSimilarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  return 1 - levenshtein(a, b) / max;
}

/**
 * Combined trigram Jaccard + Levenshtein similarity in [0, 1].
 * The two signals are complementary: Jaccard is robust to word order and
 * extra tokens, Levenshtein catches single-character slips (Azithal -> Azithral).
 *
 * This is the SCORE reported to the doctor and compared against the 0.85
 * verification threshold. It deliberately does NOT reward a strength match:
 * "Azithal 250" -> "Azithral 250" must stay below 0.85 so the doctor is
 * asked to confirm it. Strength agreement is used only to RANK candidates
 * (see {@link rankingScore}).
 */
export function similarity(a: string, b: string): number {
  const na = normalizeBrand(a);
  const nb = normalizeBrand(b);
  if (!na.length || !nb.length) return 0;
  if (na === nb) return 1;

  const j = jaccard(na, nb);
  const l = levenshteinSimilarity(na, nb);
  return Number((0.5 * j + 0.5 * l).toFixed(4));
}

/**
 * Ranking score used to ORDER candidates.
 *
 * Same as {@link similarity} plus a strength-agreement tie-break, so that
 * "azithral 250" is offered ahead of "azithral 500" when the doctor dictated
 * "azithal 250". The tie-break affects ordering only — never the reported
 * similarity score, and never the verification threshold.
 */
export function rankingScore(a: string, b: string): number {
  const na = normalizeBrand(a);
  const nb = normalizeBrand(b);
  const base = similarity(na, nb);

  const numA = na.match(/\b(\d{2,4})\b/);
  const numB = nb.match(/\b(\d{2,4})\b/);
  if (numA && numB && numA[1] === numB[1]) {
    return Math.min(1.5, base + 0.12);
  }
  return base;
}

/**
 * Searches a supplied formulary for the closest match to a dictated brand.
 *
 * Pure: the rows are passed in, so this runs identically on the server and in
 * the browser.
 */
export function searchFormularyIn(
  formulary: FormularyEntry[],
  brandName: string,
  limit = 2,
): FormularySearchResult {
  const needle = normalizeBrand(brandName);
  if (!needle) return { score: 0, alternatives: [] };

  const scored: { entry: FormularyEntry; score: number; rank: number }[] = [];
  for (const entry of formulary) {
    // Cheap pre-filter: skip rows that share no character with the needle.
    let shared = false;
    for (const ch of new Set(needle.replace(/\s/g, ""))) {
      if (entry.normalized_name.includes(ch)) {
        shared = true;
        break;
      }
    }
    if (!shared) continue;

    const score = similarity(needle, entry.normalized_name);
    if (score > 0.25) {
      scored.push({ entry, score, rank: rankingScore(needle, entry.normalized_name) });
    }
  }

  // Order by the ranking score (strength tie-break), but report the true
  // similarity score, which is what the 0.85 threshold is applied to.
  scored.sort((x, y) => y.rank - x.rank);

  const best = scored[0];
  const alternatives = scored
    .slice(1, 1 + limit)
    .filter((s) => s.score >= 0.2)
    .map((s) => s.entry);

  return {
    score: best ? best.score : 0,
    best: best?.entry,
    alternatives,
  };
}

/** Result of a formulary lookup for one dictated brand name. */
export interface FormularySearchResult {
  score: number;
  best?: FormularyEntry;
  alternatives: FormularyEntry[];
}

/**
 * Minimal in-memory fallback used only if `data/indian_formulary.json` is
 * missing at runtime. Keeps the demo flow alive instead of crashing.
 */
export const SEED_FALLBACK: Omit<FormularyEntry, "normalized_name">[] = [
  { brand_name: "Dolo 650", generic_name: "Paracetamol", strength: "650 mg", manufacturer: "Cipla", form: "Tablet", schedule_class: "OTC" },
  { brand_name: "Dolo 500", generic_name: "Paracetamol", strength: "500 mg", manufacturer: "Cipla", form: "Tablet", schedule_class: "OTC" },
  { brand_name: "Pan-D", generic_name: "Domperidone + Pantoprazole", strength: "70 mg", manufacturer: "Alkem", form: "Capsule", schedule_class: "H" },
  { brand_name: "Azithral 250", generic_name: "Azithromycin", strength: "250 mg", manufacturer: "Alembic", form: "Tablet", schedule_class: "H" },
  { brand_name: "Azithral 500", generic_name: "Azithromycin", strength: "500 mg", manufacturer: "Alembic", form: "Tablet", schedule_class: "H" },
  { brand_name: "Augmentin 625", generic_name: "Amoxycillin + Clavulanic Acid", strength: "625 mg", manufacturer: "GSK", form: "Tablet", schedule_class: "H" },
  { brand_name: "Cetirizine 10", generic_name: "Cetirizine", strength: "10 mg", manufacturer: "Cipla", form: "Tablet", schedule_class: "H1" },
];

/** Returns the seed fallback with the normalised matching key filled in. */
export function seedFallbackFormulary(): FormularyEntry[] {
  return SEED_FALLBACK.map((row) => ({
    ...row,
    normalized_name: normalizeBrand(row.brand_name),
  }));
}
