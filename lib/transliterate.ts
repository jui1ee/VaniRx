/**
 * Cross-script transliteration helpers.
 *
 * The offline formulary is Latin-script (brand names as printed on packs:
 * "Dolo 650", "Pan-D"). A doctor dictating in Hindi/Marathi/Tamil produces
 * Devanagari or Tamil text, and the speech engine returns that script
 * verbatim. Without a bridge, every medicine extracted from a Hindi dictation
 * fails to ground.
 *
 * Two mechanisms live here:
 *
 *  1. {@link foldScript} converts non-Latin scripts into an approximate Latin
 *     romanisation ("डोलो ६५०" -> "dolo 650").
 *
 *  2. {@link phoneticSkeleton} drops vowels from the folded text so that
 *     romanisation error disappears ("पैन-डी" -> "pain-d" -> "pn-d" and
 *     "Pan-D" -> "pn-d"). A skeleton match is a *phonetic* match.
 *
 * Both are pure and dependency-free so they can be bundled into client
 * components and used by the server parser alike.
 *
 * The lookup tables are written with \uXXXX escapes on purpose: Devanagari
 * combining matras are visually ambiguous when editing by hand, and an
 * ASCII-only source file cannot be corrupted by an editor's encoding guess.
 */

/** Devanagari digits. */
const DEVANAGARI_DIGITS: Record<string, string> = {
  "\u0966": "0",
  "\u0967": "1",
  "\u0968": "2",
  "\u0969": "3",
  "\u096A": "4",
  "\u096B": "5",
  "\u096C": "6",
  "\u096D": "7",
  "\u096E": "8",
  "\u096F": "9",
};

/**
 * Devanagari letters -> approximate Latin.
 * Independent vowels, dependent matras and consonants are all in one table
 * because Devanagari has no precomposed "matra" forms: "डो" is two code
 * points and must map to "do".
 */
const DEVANAGARI: Record<string, string> = {
  // Independent vowels.
  "\u0905": "a", "\u0906": "aa", "\u0907": "i", "\u0908": "ee",
  "\u0909": "u", "\u090A": "oo", "\u090B": "ri", "\u090C": "e",
  "\u090D": "ai", "\u090E": "o", "\u090F": "au",
  "\u0914": "au",
  // Dependent matras.
  "\u093E": "a", "\u093F": "i", "\u0940": "ee", "\u0941": "u",
  "\u0942": "oo", "\u0943": "ri", "\u0947": "e", "\u0948": "ai",
  "\u094B": "o", "\u094C": "au",
  // Consonants.
  "\u0915": "k", "\u0916": "kh", "\u0917": "g", "\u0918": "gh",
  "\u0919": "ng", "\u091A": "ch", "\u091B": "chh", "\u091C": "j",
  "\u091D": "jh", "\u091E": "ny", "\u091F": "t", "\u0920": "th",
  "\u0921": "d", "\u0922": "dh", "\u0923": "n", "\u0924": "t",
  "\u0925": "th", "\u0926": "d", "\u0927": "dh", "\u0928": "n",
  "\u092A": "p", "\u092B": "ph", "\u092C": "b", "\u092D": "bh",
  "\u092E": "m", "\u092F": "y", "\u0930": "r", "\u0932": "l",
  "\u0935": "v", "\u0936": "sh", "\u0937": "sh", "\u0938": "s",
  "\u0939": "h", "\u0933": "l", "\u0958": "q", "\u0959": "kh",
  "\u095A": "g", "\u095B": "z", "\u095C": "d", "\u095D": "dh",
  "\u095E": "f",
  // Marks, signs and punctuation.
  "\u0902": "n", "\u0901": "n", "\u0903": "h", "\u093C": "",
  "\u094D": "", "\u0964": ".", "\u0965": ".",
};

/** Tamil letters -> approximate Latin. */
const TAMIL: Record<string, string> = {
  // Independent vowels.
  "\u0B85": "a", "\u0B86": "aa", "\u0B87": "i", "\u0B88": "ee",
  "\u0B89": "u", "\u0B8A": "oo", "\u0B8B": "e", "\u0B8C": "ee",
  "\u0B8D": "ai", "\u0B8E": "o", "\u0B8F": "oo", "\u0B90": "au",
  "\u0B83": "h",
  // Dependent matras.
  "\u0BBE": "a", "\u0BBF": "i", "\u0BC0": "ee", "\u0BC1": "u",
  "\u0BC2": "oo", "\u0BC6": "e", "\u0BC7": "ee", "\u0BC8": "ai",
  "\u0BCA": "o", "\u0BCB": "o", "\u0BCC": "au",
  // Consonants.
  "\u0B95": "k", "\u0B99": "ng", "\u0B9A": "ch", "\u0B9E": "nj",
  "\u0B9F": "t", "\u0BA3": "n", "\u0BA4": "th", "\u0BA8": "n",
  "\u0BA9": "p", "\u0BAE": "m", "\u0BAF": "y", "\u0BB0": "r",
  "\u0BB2": "l", "\u0BB5": "v", "\u0BB4": "zh", "\u0BB3": "l",
  "\u0BB1": "r",
  "\u0B9C": "j", "\u0BB7": "sh", "\u0BB8": "s", "\u0BB9": "h",
  // Marks.
  "\u0B82": "n", "\u0BCD": "",
};

/** Bengali letters -> approximate Latin. */
const BENGALI: Record<string, string> = {
  // Independent vowels.
  "\u0985": "o", "\u0986": "a", "\u0987": "i", "\u0988": "ee",
  "\u0989": "u", "\u098A": "oo", "\u098B": "e", "\u098C": "oi",
  "\u098F": "o", "\u0990": "ou",
  // Dependent matras.
  "\u09BE": "a", "\u09BF": "i", "\u09C0": "ee", "\u09C1": "u",
  "\u09C2": "oo", "\u09C7": "e", "\u09C8": "oi", "\u09CB": "o",
  "\u09CC": "ou",
  // Consonants.
  "\u0995": "k", "\u0996": "kh", "\u0997": "g", "\u0998": "gh",
  "\u0999": "ng", "\u099A": "ch", "\u099B": "chh", "\u099C": "j",
  "\u099D": "jh", "\u099E": "ny", "\u099F": "t", "\u09A0": "th",
  "\u09A1": "d", "\u09A2": "dh", "\u09A3": "n", "\u09A4": "t",
  "\u09A5": "th", "\u09A6": "d", "\u09A7": "dh", "\u09A8": "n",
  "\u09AA": "p", "\u09AB": "ph", "\u09AC": "b", "\u09AD": "bh",
  "\u09AE": "m", "\u09AF": "j", "\u09B0": "r", "\u09B2": "l",
  "\u09B6": "sh", "\u09B7": "sh", "\u09B8": "s", "\u09B9": "h",
  // Marks.
  "\u0982": "n", "\u0983": "h", "\u0981": "n", "\u09CD": "",
};

/** Bengali digits. */
const BENGALI_DIGITS: Record<string, string> = {
  "\u09E6": "0", "\u09E7": "1", "\u09E8": "2", "\u09E9": "3",
  "\u09EA": "4", "\u09EB": "5", "\u09EC": "6", "\u09ED": "7",
  "\u09EE": "8", "\u09EF": "9",
};

/** Matches any character outside the printable ASCII range. */
const NON_ASCII = /[^\x20-\x7E]/;

/**
 * True when the text contains a script other than plain Latin ASCII.
 * Used to decide whether a phonetic (skeleton) match is appropriate.
 */
export function hasNonLatinScript(text: string): boolean {
  return NON_ASCII.test(text);
}

/** Converts one character using the tables above. */
function foldChar(ch: string): string {
  return (
    DEVANAGARI[ch] ??
    DEVANAGARI_DIGITS[ch] ??
    TAMIL[ch] ??
    BENGALI[ch] ??
    BENGALI_DIGITS[ch] ??
    ch
  );
}

/**
 * Converts Devanagari / Tamil / Bengali text into an approximate Latin
 * romanisation. Latin characters pass through untouched.
 *
 * The romanisation is intentionally phonetic rather than scholarly: it only
 * has to make the Latin formulary reachable from a spoken Indian-language
 * brand name.
 */
export function foldScript(text: string): string {
  if (!text) return "";
  let out = "";
  for (const ch of text) out += foldChar(ch);
  return out;
}

/**
 * The result of {@link foldScriptWithMap}: the romanised text plus a map back
 * to the original character offsets.
 */
export interface FoldResult {
  /** The romanised text. */
  text: string;
  /** `map[i]` is the ORIGINAL character index that produced `text[i]`. */
  map: number[];
}

/**
 * Same as {@link foldScript}, but keeps a character-level offset map so a
 * match found in the folded text can be located in the original text.
 *
 * The map is what lets the parser slice the ORIGINAL transcript for the
 * instruction context ("subah-shaam", "teen din") that follows a drug name
 * written in Devanagari.
 */
export function foldScriptWithMap(text: string): FoldResult {
  let out = "";
  const map: number[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const folded = foldChar(ch);
    out += folded;
    // Every character of the replacement points back at the original char.
    for (let k = 0; k < folded.length; k++) map.push(i);
  }

  return { text: out, map };
}

/**
 * Reduces text to its phonetic skeleton: lowercase, vowels removed, spaces
 * removed, digits and hyphens kept.
 *
 *   "Dolo 650"  -> "dl650"
 *   "पैन-डी"     -> "pain-d" -> "pn-d"
 *   "Pan-D"     -> "pn-d"
 *
 * Two skeleton-equal strings sound the same to a pharmacist, which is what
 * makes cross-script brand matching possible.
 */
export function phoneticSkeleton(text: string): string {
  const folded = foldScript(text).toLowerCase();
  let out = "";
  for (const ch of folded) {
    if (ch >= "0" && ch <= "9") {
      out += ch;
      continue;
    }
    if (ch === "-") {
      out += ch;
      continue;
    }
    if (ch < "a" || ch > "z") continue;
    if ("aeiou".includes(ch)) continue;
    out += ch;
  }
  return out;
}
