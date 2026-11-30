import type { FormularyEntry, ScheduleClass } from "./types";
import { hasNonLatinScript, phoneticSkeleton } from "./transliterate";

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
 *
 * Two matching passes run in order:
 *
 *  1. **Exact/lexical pass** — the trigram Jaccard + Levenshtein score. This
 *     is the score reported to the doctor and compared against the 0.85
 *     verification threshold.
 *
 *  2. **Phonetic pass** — for dictations written in a non-Latin script
 *     (Devanagari, Tamil, Bengali) the brand is romanised and reduced to a
 *     phonetic skeleton, then compared against the skeleton of every
 *     formulary row. A skeleton hit is how "पैन-डी" reaches "Pan-D".
 *     Phonetic hits are reported with a capped score so they never silently
 *     clear the verification threshold: a doctor still confirms them.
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

  let best = scored[0];
  let alternatives = scored
    .slice(1, 1 + limit)
    .filter((s) => s.score >= 0.2)
    .map((s) => s.entry);

  // Phonetic fallback: only when the lexical pass found nothing usable.
  if (!best || best.score < 0.25) {
    const phonetic = searchFormularyPhonetic(formulary, brandName, limit);
    if (phonetic.best && (!best || phonetic.rank > best.rank)) {
      best = { entry: phonetic.best, score: phonetic.score, rank: phonetic.rank };
      alternatives = phonetic.alternatives;
    } else if (phonetic.alternatives.length && alternatives.length === 0) {
      alternatives = phonetic.alternatives;
    }
  }

  return {
    score: best ? best.score : 0,
    best: best?.entry,
    alternatives,
  };
}

/**
 * Phonetic (skeleton) formulary search.
 *
 * Used for dictations in a non-Latin script. The score is capped below the
 * verification threshold on purpose: a phonetic match tells the doctor "this
 * is probably the drug you meant", it does not prove it.
 */
export function searchFormularyPhonetic(
  formulary: FormularyEntry[],
  brandName: string,
  limit = 2,
): { score: number; rank: number; best?: FormularyEntry; alternatives: FormularyEntry[] } {
  const needle = phoneticSkeleton(brandName);
  if (needle.length < 3) return { score: 0, rank: 0, alternatives: [] };

  const scored: { entry: FormularyEntry; score: number }[] = [];
  for (const entry of formulary) {
    const skeleton = phoneticSkeleton(entry.normalized_name);
    if (skeleton.length < 3) continue;
    if (skeleton !== needle) continue;
    // Prefer the shortest skeleton: "dl650" should beat "dl650mg" for "dolo 650".
    scored.push({ entry, score: needle.length / skeleton.length });
  }

  if (scored.length === 0) return { score: 0, rank: 0, alternatives: [] };

  // Strongest match = longest needle relative to the row, then shortest row.
  scored.sort((a, b) => b.score - a.score || a.entry.normalized_name.length - b.entry.normalized_name.length);

  // Capped at 0.8: below VERIFICATION_THRESHOLD (0.85), so the doctor always
  // gets the "Verify Drug" confirmation step for a phonetic hit.
  const bestScore = Math.min(0.8, Math.max(0.5, scored[0].score));

  return {
    score: bestScore,
    // A phonetic hit ranks below any lexical hit: it is a weaker signal.
    rank: bestScore,
    best: scored[0].entry,
    alternatives: scored.slice(1, 1 + limit).map((s) => s.entry),
  };
}

/**
 * True when the text needs the phonetic bridge to reach the Latin formulary.
 * Latin-only text (the common case) never pays for the extra pass.
 */
export function needsPhoneticMatch(text: string): boolean {
  return hasNonLatinScript(text);
}

/**
 * A phonetic index of the formulary: skeleton -> rows.
 *
 * Built once per request. The skeleton is the vowel-stripped romanisation, so
 * "पैन-डी" (folded to "pain-dee", skeleton "pn-d") lands on "Pan-D"
 * (skeleton "pn-d").
 */
export interface PhoneticIndex {
  bySkeleton: Map<string, FormularyEntry[]>;
}

const EMPTY_PHONETIC_INDEX: PhoneticIndex = { bySkeleton: new Map() };

/** Builds the phonetic index for a formulary. */
export function buildPhoneticIndex(formulary: FormularyEntry[]): PhoneticIndex {
  const bySkeleton = new Map<string, FormularyEntry[]>();
  for (const entry of formulary) {
    const skeleton = phoneticSkeleton(entry.normalized_name);
    if (skeleton.length < 3) continue;
    const list = bySkeleton.get(skeleton);
    if (list) list.push(entry);
    else bySkeleton.set(skeleton, [entry]);
  }
  return { bySkeleton };
}

/** Returns the empty phonetic index (used when no formulary is supplied). */
export function emptyPhoneticIndex(): PhoneticIndex {
  return EMPTY_PHONETIC_INDEX;
}

/**
 * Canonical comparison key: lowercase, every non-alphanumeric run becomes a
 * single space, collapsed.
 *
 *   "Pan-D"   -> "pan d"
 *   "pan d"   -> "pan d"
 *   "Dolo650" -> "dolo650"
 *
 * Used so a hyphen, a space or a missing space never separates a query from
 * the brand it names.
 */
export function canonKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The stem of a brand: its name without the trailing strength.
 *
 *   "dolo 650" -> "dolo"
 *   "azithral 5d" -> "azithral"
 *
 * The doctor typing "dolo" wants every Dolo pack size, so the strength must
 * not be part of the matching key — it is a tie-breaker instead.
 */
export function stemKey(text: string): string {
  const key = canonKey(text);
  const tokens = key.split(" ").filter(Boolean);
  while (tokens.length > 1 && /^\d+[a-z]*$/.test(tokens[tokens.length - 1])) {
    tokens.pop();
  }
  return tokens.join(" ");
}

/**
 * Fuzzy search over the formulary, for the type-ahead suggestions.
 *
 * The doctor types a brand name letter by letter ("D", "Do", "Dol", "Dolo")
 * and expects the real brands to appear as they type. The signals, strongest
 * first:
 *
 *  1. **Exact stem** — "dolo" matches "Dolo 650", "Dolo 500" and "Dolo"
 *     because the trailing strength is stripped before comparing. Without
 *     this, typing "dolo" never showed "Dolo 650" at all: the length
 *     penalty pushed every pack size below the unrelated brands.
 *  2. **Prefix** — "dol" matches "Dolowin".
 *  3. **Substring**, but only on word boundaries — "pan d" must not match
 *     inside "Dolospan DP".
 *  4. **Generic name** — typing "paracetamol" offers the brands of it.
 *  5. **Fuzzy** — trigram Jaccard + Levenshtein, so "Azithal" still finds
 *     "Azithral 250".
 *  6. **Phonetic** — so "dolo" reaches "Dhulo" and a Devanagari query
 *     reaches the Latin formulary.
 *
 * Results are ordered best-first and capped at `limit`.
 */
export function suggestBrands(
  formulary: FormularyEntry[],
  query: string,
  limit = 8,
): {
  brand_name: string;
  generic_name: string;
  strength: string;
  manufacturer: string;
  form: string;
  schedule_class: ScheduleClass;
  score: number;
}[] {
  const trimmed = query.trim();
  if (trimmed.length < 1) return [];

  const queryCanon = canonKey(trimmed);
  const queryStem = stemKey(trimmed);
  const queryHasStrength = queryCanon !== queryStem;
  // The strength the doctor typed, if any: "dolo 6" -> "6".
  const queryStrength = queryHasStrength
    ? (queryCanon.split(" ").pop() ?? "")
    : "";
  const querySkeleton = phoneticSkeleton(trimmed);
  const queryGeneric = normalizeBrand(trimmed);

  const scored: { entry: FormularyEntry; score: number }[] = [];
  const seen = new Set<string>();

  for (const entry of formulary) {
    const name = entry.normalized_name;
    if (!name) continue;

    const nameCanon = canonKey(name);
    const nameStem = stemKey(name);
    const hasStrength = nameCanon !== nameStem;
    const nameStrength = hasStrength ? (nameCanon.split(" ").pop() ?? "") : "";

    let score = 0;

    // A length penalty keeps the CLOSEST brand first among equally-matching
    // ones: typing "do" must rank "Dolo 650" (stem "dolo") above "Dolocel"
    // (stem "dolocel") and above "Dolo-T" (stem "dolo t").
    const lengthPenalty = (stemLen: number, queryLen: number) =>
      queryLen === 0 ? 0 : (stemLen - queryLen) / (stemLen * 12);

    if (queryHasStrength) {
      // The doctor typed a strength ("dolo 6", "dolo 650"), so the pack size
      // is the discriminator and the brand alone is not enough.
      if (nameStem === queryStem && nameStrength === queryStrength) {
        // 1) Exact brand + exact strength.
        score = 1;
      } else if (nameStem === queryStem && nameStrength.startsWith(queryStrength)) {
        // 2) Exact brand, strength prefix ("6" matches "650").
        score = 0.97;
      } else if (nameStem.startsWith(queryStem) && nameStrength.startsWith(queryStrength)) {
        // 3) Brand prefix and strength prefix.
        score = 0.9 - lengthPenalty(nameStem.length, queryStem.length);
      } else if (nameStem === queryStem) {
        // 4) Right brand, wrong strength — still a candidate, ranked lower.
        score = 0.7;
      }
    } else if (nameStem === queryStem) {
      // 5) Exact brand stem, no strength typed ("dolo" matches every pack).
      score = 1;
    } else if (queryStem.length >= 1 && nameStem.startsWith(queryStem)) {
      // 6) Stem prefix match.
      score = 0.9 - lengthPenalty(nameStem.length, queryStem.length);
    } else if (queryCanon.length >= 2 && nameCanon.startsWith(queryCanon)) {
      // 7) Canon prefix match.
      score = 0.85 - lengthPenalty(nameCanon.length, queryCanon.length);
    } else if (queryCanon.length >= 3 && hasWordBoundaryMatch(nameCanon, queryCanon)) {
      // 8) Substring match, on word boundaries only.
      score = 0.75;
    } else if (
      queryCanon.length >= 4 &&
      canonKey(entry.generic_name).includes(queryCanon)
    ) {
      // 9) The doctor typed the generic name.
      score = 0.65;
    } else {
      // 10) Fuzzy match.
      const fuzzy = similarity(queryGeneric, name);
      if (fuzzy >= 0.45) {
        score = fuzzy * 0.7;
      } else if (querySkeleton.length >= 3) {
        // 11) Phonetic match.
        const skeleton = phoneticSkeleton(name);
        if (skeleton === querySkeleton) {
          score = 0.55;
        } else if (skeleton.startsWith(querySkeleton) || querySkeleton.startsWith(skeleton)) {
          score = 0.45;
        }
      }
    }

    if (score <= 0) continue;

    // One row per brand name: keep the best-scoring variant.
    const key = entry.brand_name;
    const existing = scored.find((s) => s.entry.brand_name === key);
    if (existing) {
      if (score > existing.score) existing.score = score;
      continue;
    }
    seen.add(key);
    scored.push({ entry, score });
  }

  // Order by score, then by how useful the row is as a prescription:
  // oral solids first (a doctor prescribing paracetamol does not mean the
  // eye drops), then rows that carry a strength, then the shorter name.
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;

    const formRank = (form: string) => {
      const f = (form ?? "").toLowerCase();
      if (f.includes("tablet")) return 0;
      if (f.includes("capsule")) return 1;
      if (f.includes("syrup")) return 2;
      if (f.includes("sachet")) return 3;
      if (f.includes("injection")) return 4;
      return 5;
    };

    const formDiff = formRank(a.entry.form) - formRank(b.entry.form);
    if (formDiff !== 0) return formDiff;

    const aStrength = a.entry.strength ? 0 : 1;
    const bStrength = b.entry.strength ? 0 : 1;
    if (aStrength !== bStrength) return aStrength - bStrength;

    const lenDiff = a.entry.brand_name.length - b.entry.brand_name.length;
    if (lenDiff !== 0) return lenDiff;

    return a.entry.brand_name.localeCompare(b.entry.brand_name);
  });

  return scored.slice(0, limit).map((s) => ({
    brand_name: s.entry.brand_name,
    generic_name: s.entry.generic_name,
    strength: s.entry.strength,
    manufacturer: s.entry.manufacturer,
    form: s.entry.form,
    schedule_class: s.entry.schedule_class,
    score: Number(s.score.toFixed(4)),
  }));
}

/**
 * True when `needle` appears in `haystack` at a word boundary.
 *
 * "pan d" must not match inside "dolospan dp" — that is a different drug.
 */
function hasWordBoundaryMatch(haystack: string, needle: string): boolean {
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;

    const end = at + needle.length;
    const before = at === 0 ? " " : haystack[at - 1];
    const after = end >= haystack.length ? " " : haystack[end];

    if (before === " " && after === " ") return true;
    from = at + 1;
  }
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
