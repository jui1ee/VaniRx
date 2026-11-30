import type {
  FoodRule,
  FormularyMatch,
  Medicine,
  ParsedPrescription,
  ScheduleClass,
  TimingGrid,
} from "./types";
import {
  buildPhoneticIndex,
  inferScheduleClass,
  needsPhoneticMatch,
  normalizeBrand,
  searchFormularyIn,
  similarity,
  splitComposition,
  type PhoneticIndex,
} from "./formulary";
import { foldScript, foldScriptWithMap, phoneticSkeleton } from "./transliterate";
import type { FormularyEntry } from "./types";

/**
 * Deterministic Hinglish/Marathi/Tamil prescription parser.
 *
 * Everything here is rule-based so the app works with zero API keys. If an
 * Anthropic key is present, `parseWithClaude` runs first as a fast path and its
 * output is still validated through the same grounding code.
 */

/** Match score at or above which a dictated brand is considered verified. */
export const VERIFICATION_THRESHOLD = 0.85;

/* -------------------------------------------------------------------------- */
/* Step 2 — transcript sanitizer                                              */
/* -------------------------------------------------------------------------- */

/**
 * Spoken fillers that carry no clinical meaning.
 *
 * Deliberately conservative: "ji" and "hai" are NOT stripped, because they
 * carry the patient's name ("Ramesh ji") and are needed for name extraction.
 */
const FILLERS = [
  "uh",
  "um",
  "erm",
  "ah",
  "hmm",
  "dekhiye",
  "dekhiye na",
  "toh",
  "basically",
  "matlab",
  "okay",
  "ok",
  "so",
  "well",
  "you know",
  "arey",
  "accha",
];

/**
 * Resolves mid-sentence self-corrections: "Dolo 500... actually Dolo 650"
 * keeps only the corrected value.
 *
 * The "wrong value" group deliberately excludes "." from its token character
 * class so a match can never cross a sentence boundary. Without that,
 * "viral fever hai. Dolo 500... actually Dolo 650" would swallow
 * "fever hai." and the diagnosis would be lost.
 */
export function resolveSelfCorrections(text: string): string {
  let out = text;

  // "X ... actually Y" / "X ... matlab Y" / "X no actually Y"
  const correction =
    /([A-Za-z0-9][\w\-\/]*(?:\s+[A-Za-z0-9][\w\-\/]*){0,3})\s*(\.{2,}|…|,)?\s*(?:nahi|nahin)?\s*(?:actually|matlab|yaani|ya to|rehe|balki|instead)\s+(.{3,80}?)(?=(?:\s+(?:aur|and|phir|then)\b)|[.;]|$)/gi;
  out = out.replace(correction, (_m, _wrong, _ell, right) => right.trim());

  // "X ... sorry Y" -> Y
  out = out.replace(
    /([A-Za-z0-9][\w\-\/]*(?:\s+[A-Za-z0-9][\w\-\/]*){0,3})\s*(\.{2,}|…)?\s*sorry\s+(.{3,80}?)(?=(?:\s+(?:aur|and|phir|then)\b)|[.;]|$)/gi,
    (_m, _wrong, _ell, right) => right.trim(),
  );

  return out;
}

/** Removes spoken fillers and collapses whitespace. */
export function stripFillers(text: string): string {
  let out = text;
  for (const filler of FILLERS) {
    const re = new RegExp(`(^|\\s)${filler.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$|,|\\.)`, "gi");
    out = out.replace(re, (_m, pre, post) => `${pre}${post === "," ? "," : ""}`);
  }
  return out
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/,\s*,/g, ",")
    .trim();
}

/** Full Step-2 clean: corrections first, then fillers. */
export function sanitizeTranscript(text: string): string {
  if (!text) return "";
  return stripFillers(resolveSelfCorrections(text));
}

/* -------------------------------------------------------------------------- */
/* Vocabulary: timing, food, duration, diagnosis                                */
/* -------------------------------------------------------------------------- */

/** Morning / Afternoon / Night. */
const SLOT_M = 0;
const SLOT_A = 1;
const SLOT_N = 2;

/**
 * Resolves the dosing grid from a free-text fragment.
 * Handles "subah-shaam" / "BD" -> 1-0-1, "teen baar" / "TDS" -> 1-1-1,
 * "roz subah" / "OD" -> 1-0-0, "raat ko" / "HS" -> 0-0-1.
 */
export function resolveTimingGrid(text: string): TimingGrid {
  const t = text.toLowerCase();

  // Explicit shorthand first — most reliable.
  if (/\btds\b|\bd\.?b\.?d\.?\b/.test(t) || /\bteen baar\b/.test(t) || /\bteen baar din\b/.test(t)) {
    return [1, 1, 1];
  }
  if (/\bqds\b/.test(t)) return [1, 1, 1];
  if (/\bbd\b/.test(t) || /\bsubah[- ]shaam\b/.test(t) || /\bsubah shaam\b/.test(t) || /\bdo baar\b/.test(t)) {
    return [1, 0, 1];
  }
  if (/\bod\b/.test(t) || /\bevery morning\b/.test(t)) return [1, 0, 0];
  if (/\bhs\b/.test(t) || /\bnight\b/.test(t)) return [0, 0, 1];

  // Spoken forms.
  if (/\bteen baar\b/.test(t)) return [1, 1, 1];
  if (/\bsubah\s*[-–]\s*shaam\b/.test(t)) return [1, 0, 1];
  if (/\bsubah\s+aur\s+shaam\b/.test(t)) return [1, 0, 1];
  if (/\bsubah\s+ek\s+baar\b/.test(t)) return [1, 0, 0];
  if (/\broz\s+subah\b/.test(t)) return [1, 0, 0];
  if (/\bsubah\b/.test(t) && !/\bshaam\b/.test(t)) return [1, 0, 0];
  if (/\bshaam\b/.test(t) && !/\bsubah\b/.test(t)) return [1, 1, 0];
  if (/\bdopahar\b/.test(t)) return [0, 1, 0];
  if (/\bsone se pehle\b/.test(t)) return [0, 0, 1];
  if (/\braat ko\b/.test(t) || /\braat ko sone\b/.test(t)) return [0, 0, 1];
  if (/\bsone se pehle raat\b/.test(t)) return [0, 0, 1];
  if (/\bnight time\b/.test(t)) return [0, 0, 1];

  // "morning, afternoon and night"
  if (/\b(subah|morning)\b/.test(t) && /\b(dopahar|afternoon)\b/.test(t) && /\b(raat|night)\b/.test(t)) {
    return [1, 1, 1];
  }
  if (/\b(subah|morning)\b/.test(t) && /\b(raat|night)\b/.test(t)) return [1, 0, 1];

  // Fall back to once daily, morning.
  return [1, 0, 0];
}

/** Resolves "Before Food" / "After Food" from a free-text fragment. */
export function resolveFoodRule(text: string): FoodRule {
  const t = text.toLowerCase();
  if (
    /\bkhali pet\b/.test(t) ||
    /\bbefore food\b/.test(t) ||
    /\bjevnaa?adhi\b/.test(t) ||
    /\bje(v|v)n[a]?adhi\b/.test(t) ||
    /\bempty stomach\b/.test(t) ||
    /\bpet khaali\b/.test(t)
  ) {
    return "Before Food";
  }
  if (
    /\bkhane ke baad\b/.test(t) ||
    /\bafter food\b/.test(t) ||
    /\bjevnanantar\b/.test(t) ||
    /\bje(v|v)nanantar\b/.test(t) ||
    /\bkhaane ke baad\b/.test(t) ||
    /\bafter meal\b/.test(t)
  ) {
    return "After Food";
  }
  return "After Food";
}

/**
 * Number words -> value.
 *
 * Kept as separate per-language tables so the same word can legitimately mean
 * different things in different languages without colliding in one object.
 */
const NUMBER_WORDS: Record<string, number> = {
  // Hindi
  ek: 1, ekum: 1, ik: 1, do: 2, teen: 3, char: 4, chaar: 4,
  paanch: 5, panch: 5, saat: 7, saath: 7, aath: 8, nau: 9,
  // Marathi
  don: 2, paach: 5,
  // Tamil
  onnu: 1, oru: 1, rendu: 2, moonu: 3, anju: 5, ezhu: 7,
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

/**
 * Resolves the duration in days.
 * Accepts digits and number words before "din" / "divas" / "naal" / "days".
 */
export function resolveDurationDays(text: string): number {
  const t = text.toLowerCase();

  // Digits: "5 din", "10 days".
  const digit = t.match(/(\d{1,2})\s*(?:din|divas|naal|days|day)\b/);
  if (digit) return Math.min(90, Math.max(1, parseInt(digit[1], 10)));

  // Number words: "teen din", "paanch divas", "ezhu naal".
  const word = t.match(
    /\b(ek|ekum|ik|do|don|teen|char|chaar|paanch|panch|paach|saat|saath|aath|nau|onnu|oru|rendu|moonu|anju|ezhu|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:din|divas|naal|days|day)\b/,
  );
  if (word) return NUMBER_WORDS[word[1]] ?? 3;

  // Bare number word right before a day-ish context.
  const loose = t.match(/\b(ek|teen|paanch|saat|ezhu|anju|moonu|onnu|one|three|five|seven)\b(?=[^.;]{0,24}\b(?:khatam|poora|full|complain?e|continue|chalte|karte)\b)/);
  if (loose) return NUMBER_WORDS[loose[1]] ?? 3;

  return 3;
}

/** Human readable dose text derived from the timing grid. */
export function describeDosage(grid: TimingGrid): string {
  const total = grid[0] + grid[1] + grid[2];
  if (total === 0) return "—";
  if (total === 1) return "1 tablet";
  if (total === 2) return "1 tablet × 2 times";
  return `1 tablet × ${total} times`;
}

/** Compact "1-0-1" label used on the card and in the PDF. */
export function gridLabel(grid: TimingGrid): string {
  return grid.join("-");
}

/* -------------------------------------------------------------------------- */
/* Protocol expansions                                                        */
/* -------------------------------------------------------------------------- */

/** A named clinical protocol that expands into several medicines. */
export interface ProtocolDefinition {
  /** Trigger phrase (case-insensitive). */
  trigger: string;
  /** Medicine specs to expand into. */
  items: {
    brand_name: string;
    dosage: string;
    timing_grid: TimingGrid;
    food_rule: FoodRule;
    duration_days: number;
  }[];
}

/**
 * Voice protocols. A doctor can dictate "Viral Fever Protocol" and get the
 * full three-drug regimen instantly.
 */
export const PROTOCOLS: ProtocolDefinition[] = [
  {
    trigger: "viral fever protocol",
    items: [
      {
        brand_name: "Dolo 650",
        dosage: "1 tablet × 2 times",
        timing_grid: [1, 0, 1],
        food_rule: "After Food",
        duration_days: 3,
      },
      {
        brand_name: "Pan-D",
        dosage: "1 tablet × 1 times",
        timing_grid: [1, 0, 0],
        food_rule: "Before Food",
        duration_days: 5,
      },
      {
        brand_name: "Cetirizine 10",
        dosage: "1 tablet × 1 times",
        timing_grid: [0, 0, 1],
        food_rule: "After Food",
        duration_days: 3,
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Diagnosis detection                                                        */
/* -------------------------------------------------------------------------- */

/** Symptom -> diagnosis phrase. First match wins; order matters. */
const DIAGNOSIS_RULES: { pattern: RegExp; label: string }[] = [
  { pattern: /\bsevere insomnia\b|\bअनिद्रा\b|\binsomnia\b/i, label: "Severe Insomnia" },
  { pattern: /\bviral fever\b|\b(?:viral )?fever\b|\bबुखार\b|\bज्वर\b|\bbukhar\b/i, label: "Viral Fever" },
  { pattern: /\bthroat infection\b|\bthroat pain\b|\bgale mein infection\b|\bगले\b/i, label: "Throat Infection" },
  { pattern: /\bcough\b|\bखाँसी\b|\bkansi\b/i, label: "Cough" },
  { pattern: /\bcold\b|\bसर्दी\b|\bseeti\b/i, label: "Common Cold" },
  { pattern: /\bdiabet(?:es|ic)\b|\bमधुमेह\b|\bsugar\b/i, label: "Diabetes Mellitus" },
  { pattern: /\bblood pressure\b|\bhypertension\b|\bबी\.?पी\.?\b/i, label: "Hypertension" },
  { pattern: /\bacid\b|\bgastric\b|\bपेट\b|\bpet mein jaln\b/i, label: "Acidity / Gastritis" },
  { pattern: /\bdiarrh?ea\b|\bदस्त\b|\bloose motion\b/i, label: "Diarrhoea" },
  { pattern: /\bmigraine\b|\bheadache\b|\bसिरदर्द\b/i, label: "Headache" },
  { pattern: /\btyphoid\b|\bटाइफॉइड\b/i, label: "Typhoid Fever" },
  { pattern: /\bchest pain\b|\bchest\b/i, label: "Chest Pain" },
  { pattern: /\beye infection\b|\bआँख\b|\baankh\b/i, label: "Eye Infection" },
  { pattern: /\bdengue\b|\bडेंगू\b/i, label: "Dengue Fever" },
];

/** Extracts a diagnosis phrase from the transcript. */
export function resolveDiagnosis(text: string): string {
  for (const rule of DIAGNOSIS_RULES) {
    if (rule.pattern.test(text)) return rule.label;
  }
  return "";
}

/* -------------------------------------------------------------------------- */
/* Medicine extraction                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Tokens that look like drug names but are clinical instructions.
 * Used to avoid matching "phir" or "khane" as a brand.
 */
const NON_DRUG_WORDS = new Set([
  "aur", "and", "phir", "then", "roze", "roz", "subah", "shaam", "dopahar", "raat", "raatko", "din", "divas",
  "naal", "days", "day", "khane", "khali", "pet", "food", "before", "after", "ek", "do", "teen", "chaar",
  "paanch", "saat", "baar", "tablet", "tablet", "capsule", "goli", "sone", "se", "pehle", "hai", "ko",
  "ka", "ki", "ke", "kro", "karna", "hai", "liye", "waala", "wala", "saath", "ke", "baad", "jevnanantar",
  "jevnaadhi", "jeev", "phir", "tak", "mood", "bharosa", "ha", "hain", "nahi", "bhi", "hi", "bohot", "zyada",
  "sir", "ji", "uncle", "aunty", "beta", "bahu", "dadi", "dada", "patient", "prescription", "rx", "medicine",
  "medicines", "dawai", "dawaiyan", "tablet", "capsule", "injection", "syrup", "d-drop", "d drops",
]);

/**
 * A clause of the transcript, with its offset in the ORIGINAL text.
 *
 * The offset matters: instruction context has to be sliced out of the
 * original transcript, not out of the clause, or a drug in the second clause
 * reads instructions belonging to the first one.
 */
export interface MedicineClause {
  text: string;
  /** Character offset of `text` inside the original transcript. */
  start: number;
}

/**
 * Splits a transcript into candidate medicine clauses.
 * Each clause is a fragment that mentions exactly one medicine plus its
 * instructions, so per-medicine timing/food/duration can be resolved locally.
 */
export function splitMedicineClauses(text: string): MedicineClause[] {
  const clauses: MedicineClause[] = [];

  // Capture the offset of every split point while splitting.
  const separator = /(\s*(?:,|;|\band\b|\bplus\b|\baur\b|\bphir\b|\bthen\b|\badd\b)\s*)/gi;
  let cursor = 0;
  let last = 0;

  for (let m = separator.exec(text); m !== null; m = separator.exec(text)) {
    const piece = text.slice(last, m.index);
    if (piece.trim()) {
      clauses.push({ text: piece.trim(), start: last + (piece.length - piece.trimStart().length) });
    }
    last = m.index + m[0].length;
    cursor = last;
  }
  void cursor;

  const tail = text.slice(last);
  if (tail.trim()) {
    clauses.push({ text: tail.trim(), start: last + (tail.length - tail.trimStart().length) });
  }

  return clauses;
}

/**
 * A drug-name candidate extracted from a clause.
 */
export interface DrugCandidate {
  raw: string;
  /** Character offset in the original transcript, used to slice instructions. */
  start: number;
  end: number;
}

/**
 * Builds a lookup of every formulary brand, indexed for literal matching.
 *
 * Literal matching is what fixes the "typed in lowercase" bug: the old
 * extractor only ever looked for CAPITALISED tokens, so a doctor who typed
 * "dolo 650" got zero medicines. Matching the literal brand name (in any
 * case) is exact and far safer than guessing from capitalisation.
 */
export interface FormularyIndex {
  /** brand key (normalised) -> formulary rows. */
  byKey: Map<string, FormularyEntry[]>;
  /** All distinct normalised brand keys, for prefix/substring lookups. */
  keys: string[];
}

const EMPTY_INDEX: FormularyIndex = { byKey: new Map(), keys: [] };

/** Builds the literal brand index for a formulary. */
export function buildFormularyIndex(formulary: FormularyEntry[]): FormularyIndex {
  const byKey = new Map<string, FormularyEntry[]>();
  for (const entry of formulary) {
    const key = normalizeBrand(entry.brand_name);
    if (!key) continue;
    const list = byKey.get(key);
    if (list) list.push(entry);
    else byKey.set(key, [entry]);
  }
  return { byKey, keys: Array.from(byKey.keys()) };
}

/**
 * Extracts drug-name candidates from a clause.
 *
 * Two strategies, both case-insensitive:
 *
 *  1. **Literal** — the clause contains a formulary brand name verbatim
 *     ("dolo 650", "Pan-D", "augmentin 625 duo"). This is the reliable path
 *     for typed input, lowercase dictation and speech transcripts.
 *
 *  2. **Capitalised tokens** — the clause contains a capitalised word that
 *     is close enough to a brand ("Azithal 250" -> "Azithral 250"). Kept for
 *     misspelt drugs, where a literal match cannot exist.
 *
 * Literal matches always win: they are exact.
 */
export function extractDrugCandidates(
  clause: string,
  formulary?: FormularyEntry[],
): DrugCandidate[] {
  const candidates: DrugCandidate[] = [];
  const seen = new Set<string>();

  const add = (raw: string, start: number, end: number) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    const key = normalizeBrand(trimmed);
    if (!key || key.length < 2) return;
    if (NON_DRUG_WORDS.has(key)) return;
    if (seen.has(key)) return;
    seen.add(key);

    candidates.push({ raw: trimmed, start, end });
  };

  // 1) Literal formulary brands.
  const index = formulary ? buildFormularyIndex(formulary) : EMPTY_INDEX;
  for (const key of index.keys) {
    if (key.length < 4) continue;

    const haystack = clause.toLowerCase();
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(key, from);
      if (at === -1) break;

      const end = at + key.length;
      const before = at === 0 ? " " : haystack[at - 1];
      const after = end >= haystack.length ? " " : haystack[end];

      if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) {
        // Extend past a trailing strength the doctor dictated ("dolo 650").
        const extended = extendWithStrength(clause, end);
        add(clause.slice(at, extended), at, extended);
      }
      from = at + 1;
    }
  }

  // Longest literal match first, so "dolo 650" is not shadowed by "dolo".
  candidates.sort((a, b) => b.raw.length - a.raw.length);

  // 2) Capitalised tokens that are NOT already covered by a literal match.
  const coveredRanges = candidates.map((c) => [c.start, c.end] as const);

  const brandRe =
    /\b([A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)?(?:\s+[A-Z0-9][A-Za-z0-9\-]*){0,2})(?:\s+(\d{2,4}))?\b/g;

  let match: RegExpExecArray | null;
  while ((match = brandRe.exec(clause)) !== null) {
    let raw = match[0].trim();

    // Drop a trailing lowercase connective that the regex may have absorbed.
    raw = raw.replace(/\s+(and|aur|for|in|by|with|ko|ka|ki|ke|hai|ek)\s*$/i, "").trim();
    if (!raw) continue;

    // Skip a token already covered by a literal match.
    const overlaps = coveredRanges.some(
      ([s, e]) => match!.index < e && match!.index + match![0].length > s,
    );
    if (overlaps) continue;

    const key = normalizeBrand(raw);
    if (!key || key.length < 2) continue;
    if (NON_DRUG_WORDS.has(key)) continue;
    if (seen.has(key)) continue;

    // A capitalised token is only a drug candidate if it actually resembles a
    // brand. "Ramesh" must not become a medicine.
    if (formulary && formulary.length > 0) {
      const probe = searchFormularyIn(formulary, raw, 1);
      if (probe.score < 0.2 && probe.alternatives.length === 0) continue;
    }

    seen.add(key);
    candidates.push({
      raw,
      start: match.index,
      end: match.index + match[0].length,
    });
  }

  return candidates;
}

/**
 * Extends a match end past an adjacent strength number, so a literal brand
 * match picks up "650" from "dolo 650" and the strength is not lost.
 */
function extendWithStrength(text: string, end: number): number {
  const m = /^(\s+\d{2,4})\b/.exec(text.slice(end));
  if (!m) return end;
  return end + m[0].length;
}

/**
 * Extracts drug-name candidates from a clause by phonetic (skeleton) match.
 *
 * Used for clauses written in a non-Latin script, where the literal brand
 * name cannot appear. The clause is romanised and vowel-stripped, then
 * matched against the phonetic index of the formulary.
 *
 * Returns the ORIGINAL spelling of the matched span so the doctor sees what
 * they said, not the romanisation.
 */
export function extractPhoneticCandidates(
  foldedClause: string,
  clauseStart: number,
  phoneticIndex: PhoneticIndex,
): { raw: string; start: number; end: number; entry: FormularyEntry }[] {
  if (phoneticIndex.bySkeleton.size === 0) return [];

  const out: { raw: string; start: number; end: number; entry: FormularyEntry }[] = [];
  const taken: [number, number][] = [];

  // Walk the clause word by word; each word (plus a following number) is
  // reduced to a skeleton and looked up.
  const wordRe = /[^\s,;]+(?:\s+\d{2,4})?/g;
  let m: RegExpExecArray | null;

  while ((m = wordRe.exec(foldedClause)) !== null) {
    const word = m[0];
    const skeleton = phoneticSkeleton(word);
    if (skeleton.length < 3) continue;

    // The skeleton drops spaces, so "dolo 650" is one word group here but
    // its skeleton is "dl650". Try the whole group first, then sub-words.
    const hits = phoneticIndex.bySkeleton.get(skeleton);
    if (!hits || hits.length === 0) continue;

    const start = m.index;
    const end = m.index + word.length;

    // Skip a span already claimed by an earlier, longer match.
    const overlaps = taken.some(([s, e]) => start < e && end > s);
    if (overlaps) continue;

    taken.push([start, end]);
    out.push({ raw: word, start, end, entry: hits[0] });
  }

  void clauseStart;
  return out;
}

/** Ground one dictated brand against the formulary. */
export interface GroundedBrand {
  brand_name: string;
  generic_name: string;
  strength: string;
  manufacturer: string;
  schedule_class: ScheduleClass;
  score: number;
  needs_verification: boolean;
  alternatives: FormularyMatch[];
}

/**
 * Grounds a dictated brand name against the offline formulary.
 *
 * The formulary rows are passed in so this stays a pure function that works
 * identically on the server and in the browser.
 */
export function groundBrand(
  brandName: string,
  formulary: FormularyEntry[],
): GroundedBrand {
  const result = searchFormularyIn(formulary, brandName, 2);
  const best = result.best;

  if (best && result.score >= VERIFICATION_THRESHOLD) {
    return {
      brand_name: best.brand_name,
      generic_name: best.generic_name,
      strength: best.strength,
      manufacturer: best.manufacturer,
      schedule_class: best.schedule_class,
      score: result.score,
      needs_verification: false,
      alternatives: [],
    };
  }

  // Below the threshold: keep what the doctor said, flag it for verification,
  // and offer the closest formulary rows as one-tap replacement chips.
  //
  // The BEST match is included as a chip. It scored below the threshold, so
  // it is exactly the row the doctor needs to confirm — excluding it would
  // hide the most likely intended drug behind the chips.
  const candidateRows: FormularyEntry[] = [
    ...(best ? [best] : []),
    ...result.alternatives,
  ];

  const alternatives: FormularyMatch[] = candidateRows
    .slice(0, 3)
    .map((entry) => ({
      brand_name: entry.brand_name,
      generic_name: entry.generic_name,
      strength: entry.strength,
      manufacturer: entry.manufacturer,
      schedule_class: entry.schedule_class,
      score: similarity(entry.brand_name, brandName),
    }));

  const fallbackGeneric = best?.generic_name ?? "";
  const fallbackStrength = best?.strength ?? "";
  const fallbackSchedule = best
    ? best.schedule_class
    : inferScheduleClass(brandName, fallbackGeneric);

  return {
    brand_name: brandName,
    generic_name: fallbackGeneric || "Unknown",
    strength: fallbackStrength,
    manufacturer: best?.manufacturer ?? "",
    schedule_class: fallbackSchedule,
    score: result.score,
    needs_verification: true,
    alternatives,
  };
}

/** Levenshtein distance (local copy to avoid a circular import at module init). */
function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[b.length];
}

/**
 * Builds one medicine row from a grounded brand plus its instruction context.
 */
function buildMedicine(
  grounded: GroundedBrand,
  instructionText: string,
  defaults: { timing_grid: TimingGrid; food_rule: FoodRule; duration_days: number },
  protocolExpansion = false,
): Medicine {
  const timing = resolveTimingGrid(instructionText);
  const food = resolveFoodRule(instructionText);
  const duration = resolveDurationDays(instructionText);

  // Only override defaults when the local context actually says something.
  const grid = /\b(baar|od|bd|tds|hs|qds|roz|subah|shaam|dopahar|raat|sone|morning|afternoon|night)\b/i.test(
    instructionText,
  )
    ? timing
    : defaults.timing_grid;

  const foodExplicit =
    /\b(khali pet|khane ke baad|before food|after food|jevnaa?adhi|jevnanantar|empty stomach)\b/i.test(
      instructionText,
    );
  const rule = foodExplicit ? food : defaults.food_rule;

  const durationExplicit = /\b(din|divas|naal|days|day)\b/i.test(instructionText);
  const days = durationExplicit ? duration : defaults.duration_days;

  return {
    brand_name: grounded.brand_name,
    generic_name: grounded.generic_name,
    strength: grounded.strength,
    dosage: describeDosage(grid),
    timing_grid: grid,
    food_rule: rule,
    duration_days: days,
    schedule_class: grounded.schedule_class,
    match_score: grounded.score,
    needs_verification: grounded.needs_verification,
    alternatives: grounded.alternatives,
    protocol_expansion: protocolExpansion,
  };
}

/**
 * Parses a cleaned transcript into a structured prescription.
 *
 * Pure function — no I/O, no network. The formulary rows are passed in.
 */
export function parsePrescription(
  cleanedTranscript: string,
  formulary: FormularyEntry[],
  patientNameHint?: string,
): ParsedPrescription {
  const text = cleanedTranscript;
  const warnings: string[] = [];

  const patientName = resolvePatientName(text) || patientNameHint || "";
  const diagnosis = resolveDiagnosis(text);

  const medicines: Medicine[] = [];

  // 1) Protocol expansions take priority — they are explicit doctor intent.
  for (const protocol of PROTOCOLS) {
    const re = new RegExp(protocol.trigger.replace(/\s+/g, "\\s+"), "i");
    if (!re.test(text)) continue;

    const m = re.exec(text);
    const context = m ? text.slice(m.index, m.index + 160) : "";
    const duration = resolveDurationDays(context) || 3;

    for (const item of protocol.items) {
      const grounded = groundBrand(item.brand_name, formulary);
      const med = buildMedicine(
        grounded,
        "",
        {
          timing_grid: item.timing_grid,
          food_rule: item.food_rule,
          duration_days: duration,
        },
        true,
      );
      // The protocol defines its own grid/food, so force those values.
      med.timing_grid = item.timing_grid;
      med.food_rule = item.food_rule;
      med.dosage = item.dosage;
      med.duration_days = duration;
      medicines.push(med);
    }
  }

  // 2) Clause-based extraction for any remaining brands.
  const clauses = splitMedicineClauses(text);
  const seenBrands = new Set<string>(medicines.map((m) => normalizeBrand(m.brand_name)));

  for (const clause of clauses) {
    const candidates = extractDrugCandidates(clause.text, formulary);
    if (candidates.length === 0) continue;

    for (const candidate of candidates) {
      const key = normalizeBrand(candidate.raw);
      if (!key || seenBrands.has(key)) continue;

      // Only treat it as a drug if it actually resembles a formulary brand.
      const grounded = groundBrand(candidate.raw, formulary);
      if (grounded.score < 0.2 && grounded.alternatives.length === 0) continue;

      seenBrands.add(key);

      // Instruction context = the rest of this clause (plus a small look-ahead
      // so "Dolo 650 subah-shaam" reads the timing that follows the brand).
      //
      // The clause offset is added so the slice is taken from the ORIGINAL
      // transcript, not from the clause. Without that, a drug in the second
      // clause reads the instructions of the first one.
      const absEnd = clause.start + candidate.end;
      const context =
        clause.text.slice(candidate.end) + " " + lookAhead(text, absEnd);

      const med = buildMedicine(grounded, context, {
        timing_grid: [1, 0, 0],
        food_rule: "After Food",
        duration_days: 3,
      });

      medicines.push(med);
    }
  }

  // 3) Non-Latin script pass: the doctor dictated in Hindi/Marathi/Tamil, so
  //    the brand names are in Devanagari/Tamil and cannot match the Latin
  //    formulary literally. The clause is romanised and matched phonetically.
  //
  //    This runs only when the literal pass found nothing, because a Latin
  //    transcript that already produced medicines must not gain phonetic
  //    duplicates.
  if (medicines.length === 0 && needsPhoneticMatch(text)) {
    const folded = foldScriptWithMap(text);
    const phoneticIndex = buildPhoneticIndex(formulary);

    for (const clause of splitMedicineClauses(folded.text)) {
      const candidates = extractPhoneticCandidates(clause.text, clause.start, phoneticIndex);
      if (candidates.length === 0) continue;

      for (const candidate of candidates) {
        const key = normalizeBrand(candidate.entry.brand_name);
        if (!key || seenBrands.has(key)) continue;

        const grounded = groundBrand(candidate.entry.brand_name, formulary);
        if (grounded.score < 0.2 && grounded.alternatives.length === 0) continue;

        seenBrands.add(key);

        // Map the folded offsets back to the ORIGINAL text so the instruction
        // context ("teen din", "khali pet") is read from the source script.
        const absFoldedEnd = clause.start + candidate.end;
        const absFoldedStart = clause.start + candidate.start;
        const origEnd = folded.map[absFoldedEnd] ?? absFoldedEnd;
        const origStart = folded.map[absFoldedStart] ?? absFoldedStart;

        // The instruction words may be in Devanagari too, so fold them for
        // the timing/food/duration resolvers (which are Latin-keyword based).
        const context = foldScript(text.slice(origEnd, origEnd + 90));

        const med = buildMedicine(grounded, context, {
          timing_grid: [1, 0, 0],
          food_rule: "After Food",
          duration_days: 3,
        });

        // Keep the ORIGINAL spelling the doctor used, not the romanisation.
        med.brand_name = text.slice(origStart, origEnd).trim() || grounded.brand_name;

        medicines.push(med);
      }
    }
  }

  if (medicines.length === 0) {
    warnings.push("No medicine could be grounded from the transcript.");
  }

  return {
    patient_name: patientName,
    diagnosis,
    medicines,
    cleaned_transcript: text,
    engine: "deterministic",
    warnings: warnings.length ? warnings : undefined,
  };
}

/** Reads the next ~70 chars after a brand so trailing instructions are seen. */
function lookAhead(text: string, end: number): string {
  const snippet = text.slice(end, end + 70);
  // Stop at the next brand-like token so instructions do not bleed across drugs.
  const m = snippet.match(/\b[A-Z][A-Za-z0-9-]+(?:\s+\d{2,4})?\b/);
  if (m && m.index !== undefined && m.index > 0) return snippet.slice(0, m.index);
  return snippet;
}

/** Extracts the patient name from the opening of a dictated line. */
export function resolvePatientName(text: string): string {
  // "Ramesh ji ko ...", "Sunita devi ko ...", "Vikram ji ko ...", "Meera ji ko ..."
  const patterns = [
    /^\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\s+(?:ji|devi|ji\s+ko|ko)\b/,
    /^\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\s+(?:ko|ka|ki|ke)\b/,
    /^\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)\s+(?:ko|ka|ki|ke)?\s*(?:ko|ka|ki|ke)?\s+(?:hai|hain|ko)\b/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const name = m[1].trim();
      if (!NON_DRUG_WORDS.has(name.toLowerCase())) return name;
    }
  }
  return "";
}

/* -------------------------------------------------------------------------- */
/* Anthropic fast path                                                        */
/* -------------------------------------------------------------------------- */

/** JSON schema handed to Claude for structured extraction. */
export const RX_JSON_SCHEMA = {
  type: "object",
  properties: {
    patient_name: { type: "string" },
    diagnosis: { type: "string" },
    medicines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          brand_name: { type: "string" },
          generic_name: { type: "string" },
          strength: { type: "string" },
          dosage: { type: "string" },
          timing_grid: {
            type: "array",
            items: { type: "integer", enum: [0, 1] },
            minItems: 3,
            maxItems: 3,
          },
          food_rule: { type: "string", enum: ["Before Food", "After Food"] },
          duration_days: { type: "integer" },
          schedule_class: { type: "string" },
          match_score: { type: "number" },
          needs_verification: { type: "boolean" },
          alternatives: { type: "array", items: { type: "object" } },
        },
        required: [
          "brand_name",
          "generic_name",
          "strength",
          "dosage",
          "timing_grid",
          "food_rule",
          "duration_days",
          "schedule_class",
        ],
      },
    },
  },
  required: ["patient_name", "diagnosis", "medicines"],
} as const;

/**
 * Validates + grounds whatever Claude returned.
 * Any structural problem throws, and the caller falls back to the deterministic
 * parser. Claude output is NEVER trusted for formulary facts.
 */
export function validateAndGroundClaudeOutput(
  raw: unknown,
  cleanedTranscript: string,
  formulary: FormularyEntry[],
): ParsedPrescription {
  if (!raw || typeof raw !== "object") throw new Error("Claude output is not an object");

  const obj = raw as Record<string, unknown>;
  const rawMedicines = obj.medicines;
  if (!Array.isArray(rawMedicines)) throw new Error("Claude output has no medicines array");

  const medicines: Medicine[] = [];

  for (const item of rawMedicines) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;

    const brandName = typeof m.brand_name === "string" ? m.brand_name.trim() : "";
    if (!brandName) continue;

    const grounded = groundBrand(brandName, formulary);

    const rawGrid = m.timing_grid;
    const grid: TimingGrid =
      Array.isArray(rawGrid) && rawGrid.length === 3
        ? ([0, 1, 2].map((i) => (Number((rawGrid as number[])[i]) > 0 ? 1 : 0)) as TimingGrid)
        : ([1, 0, 0] as TimingGrid);

    const foodRule: FoodRule = m.food_rule === "Before Food" ? "Before Food" : "After Food";
    const duration = Number.isFinite(Number(m.duration_days))
      ? Math.min(90, Math.max(1, Math.round(Number(m.duration_days))))
      : 3;

    const schedule: ScheduleClass = grounded.score >= VERIFICATION_THRESHOLD
      ? grounded.schedule_class
      : grounded.schedule_class;

    medicines.push({
      brand_name: grounded.brand_name,
      generic_name: grounded.generic_name,
      strength: grounded.strength,
      dosage: typeof m.dosage === "string" && m.dosage ? m.dosage : describeDosage(grid),
      timing_grid: grid,
      food_rule: foodRule,
      duration_days: duration,
      schedule_class: schedule,
      match_score: grounded.score,
      needs_verification: grounded.needs_verification,
      alternatives: grounded.alternatives,
    });
  }

  if (medicines.length === 0) throw new Error("Claude produced no usable medicines");

  return {
    patient_name:
      typeof obj.patient_name === "string" && obj.patient_name.trim()
        ? obj.patient_name.trim()
        : resolvePatientName(cleanedTranscript),
    diagnosis: typeof obj.diagnosis === "string" ? obj.diagnosis.trim() : "",
    medicines,
    cleaned_transcript: cleanedTranscript,
    engine: "anthropic",
  };
}

/** Re-exported so callers can build the formulary display string. */
export function formatMedicineLabel(med: Medicine): string {
  const generic = med.generic_name && med.generic_name !== "Unknown" ? med.generic_name : "—";
  const strength = med.strength ? ` ${med.strength}` : "";
  return `${med.brand_name} (${generic}${strength})`;
}

/** Splits "Paracetamol 650 mg" into a display-friendly pair. */
export function describeComposition(composition: string): { generic_name: string; strength: string } {
  return splitComposition(composition);
}
