/**
 * Shared domain types for VaniRx.
 *
 * The whole app is built around one pipeline:
 *   dictated text -> sanitizer -> parser -> grounded medicines -> prescription
 * Everything in this file is intentionally serialisable so it can cross the
 * server/client boundary as plain JSON.
 */

/** Languages the patient may prefer for the WhatsApp message + TTS voice. */
export type PatientLanguage = "Hindi" | "Marathi" | "Tamil" | "Bengali" | "English";

export const PATIENT_LANGUAGES: PatientLanguage[] = [
  "Hindi",
  "Marathi",
  "Tamil",
  "Bengali",
  "English",
];

/** Indian drug schedule classes per the Drugs and Cosmetics Rules, 1945. */
export type ScheduleClass = "OTC" | "H" | "H1" | "X" | "Schedule X";

/**
 * Morning / Afternoon / Night dosing grid.
 * `1` means "take one dose at this slot", `0` means "no dose at this slot".
 */
export type TimingGrid = [number, number, number];

/** Food timing instruction shown to the patient. */
export type FoodRule = "Before Food" | "After Food";

/** A single medicine row on a prescription card. */
export interface Medicine {
  /** Brand name exactly as dictated (cleaned). */
  brand_name: string;
  /** Generic (salt) name from the formulary, e.g. "Paracetamol". */
  generic_name: string;
  /** Strength string, e.g. "650 mg". */
  strength: string;
  /** Human readable dose text, e.g. "1 tablet". */
  dosage: string;
  /** Morning/Afternoon/Night slots. */
  timing_grid: TimingGrid;
  /** Food relation. */
  food_rule: FoodRule;
  /** Number of days the course runs. */
  duration_days: number;
  /** Schedule class of the drug. */
  schedule_class: ScheduleClass;
  /**
   * 0..1 similarity against the best formulary row.
   * >= 0.85 is treated as a verified match.
   */
  match_score: number;
  /** True when the match score is below the 0.85 confidence threshold. */
  needs_verification: boolean;
  /** Top-2 closest formulary matches offered as one-tap replacement chips. */
  alternatives: FormularyMatch[];
  /** Set when the row came from a protocol expansion (e.g. "Viral Fever Protocol"). */
  protocol_expansion?: boolean;
  /** Free-text note rendered on the card and the PDF. */
  note?: string;
}

/** A formulary candidate surfaced as a replacement chip. */
export interface FormularyMatch {
  brand_name: string;
  generic_name: string;
  strength: string;
  manufacturer: string;
  schedule_class: ScheduleClass;
  score: number;
}

/** One row of the committed offline formulary. */
export interface FormularyEntry {
  brand_name: string;
  /** Lowercased, form-stripped brand used for matching. */
  normalized_name: string;
  generic_name: string;
  strength: string;
  manufacturer: string;
  form: string;
  schedule_class: ScheduleClass;
  mock?: boolean;
}

/** The parsed-and-grounded prescription, before the doctor confirms it. */
export interface ParsedPrescription {
  patient_name: string;
  diagnosis: string;
  medicines: Medicine[];
  /** The cleaned transcript the parse was derived from. */
  cleaned_transcript: string;
  /** Which engine produced the parse. */
  engine: "deterministic" | "anthropic";
  /** True when the Claude fast path was used but failed validation. */
  fell_back?: boolean;
  /** Non-fatal notes for the doctor (e.g. "Claude output invalid, used local parser"). */
  warnings?: string[];
}

/** Prescription lifecycle state. */
export type RxStatus = "ACTIVE" | "DISPENSED";

/** A stored, approved prescription. */
export interface Prescription {
  rx_id: string;
  patient_name: string;
  age: string;
  language: PatientLanguage;
  phone: string;
  diagnosis: string;
  medicines: Medicine[];
  /** HMAC-SHA256 signature over the canonical payload. */
  signature: string;
  status: RxStatus;
  created_at: string;
  dispensed_at: string | null;
  /** Delivery mode actually used when the Rx was created. */
  delivery_mode: DeliveryMode;
  /** True when the signed PDF was also sent through WhatsApp. */
  pdf_sent?: boolean;
  /** Free-text template body rendered to the patient. */
  message: string;
  /** Language used to render `message`. */
  message_language: PatientLanguage;
}

/** How the patient message was (or was not) delivered. */
export type DeliveryMode = "simulator_and_deep_link" | "whatsapp_cloud_api";

/** One suggested brand, returned by the medicine suggestion endpoint. */
export interface MedicineSuggestion {
  brand_name: string;
  generic_name: string;
  strength: string;
  manufacturer: string;
  form: string;
  schedule_class: ScheduleClass;
  /** 0..1 match confidence against what the doctor typed. */
  score: number;
}

/** Capability flags exposed by `GET /api/capabilities`. */
export interface Capabilities {
  wispr: boolean;
  anthropic: boolean;
  whatsapp: boolean;
  /** True when the app generated and persisted its own HMAC secret at boot. */
  hmacGenerated: boolean;
  /** Human readable notes for each capability. */
  notes: Record<string, string>;
}

/** Shape of the runtime JSON store on disk. */
export interface RuntimeDb {
  version: number;
  /** Persisted HMAC secret (hex). Generated at first boot when HMAC_SECRET is unset. */
  hmacSecret: string;
  /** Monotonic prescription counter, incremented per created Rx. */
  nextRxNumber: number;
  prescriptions: Record<string, Prescription>;
  /** ISO timestamps of boot events, useful for debugging. */
  createdAt: string;
  updatedAt: string;
}

/** API error envelope used by every route. */
export interface ApiError {
  error: string;
  detail?: string;
}
