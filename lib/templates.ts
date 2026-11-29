import type { Medicine, PatientLanguage, Prescription } from "./types";
import { gridLabel } from "./parser";

/**
 * Fixed, hand-written patient templates.
 *
 * The patient-facing message is NEVER LLM-generated: elderly, low-literacy
 * patients get deterministic, jargon-free text in their own language. Every
 * template is a pure function of the prescription so the output is auditable.
 */

/** Clinic identity used across every language. */
export const CLINIC = {
  doctorName: "Dr. A. Sharma",
  nmc: "NMC #MH-48291",
  clinicName: "Sharma Clinic & Nursing Home",
  address: "Station Road, Pune 411001",
  phone: "+91 20 2555 6677",
} as const;

/** Per-language static strings. */
interface LanguageStrings {
  greeting: (name: string) => string;
  intro: (name: string, diagnosis: string) => string;
  medicineHeader: string;
  foodBefore: string;
  foodAfter: string;
  howToTake: (med: Medicine) => string;
  duration: (days: number) => string;
  footer: string;
  verifyCta: string;
  /** Spoken (TTS) variant of the message, plainer still. */
  spoken: (name: string, meds: Medicine[]) => string;
  slots: { morning: string; afternoon: string; night: string };
}

const LANGUAGES: Record<PatientLanguage, LanguageStrings> = {
  Hindi: {
    greeting: (name) => `नमस्ते ${name},`,
    intro: (name, diagnosis) => `आपके डॉक्टर ${CLINIC.doctorName} (${CLINIC.nmc}) ने आपकी जांच की है।`,
    medicineHeader: "दवाइयाँ",
    foodBefore: "खाली पेट",
    foodAfter: "खाना खाने के बाद",
    howToTake: (med) => {
      const slot = LANGUAGES.Hindi.slots;
      const times: string[] = [];
      if (med.timing_grid[0]) times.push(slot.morning);
      if (med.timing_grid[1]) times.push(slot.afternoon);
      if (med.timing_grid[2]) times.push(slot.night);
      return `${med.brand_name} — ${times.join(" और ")} — ${med.food_rule === "Before Food" ? LANGUAGES.Hindi.foodBefore : LANGUAGES.Hindi.foodAfter}`;
    },
    duration: (days) => `यह दवाई ${days} दिन तक लें।`,
    footer: "दवाई समय पर लें। कोई दिक्कत हो तो तुरंत डॉक्टर से मिलें।",
    verifyCta: "दवा लेने के लिए फार्मेसी में QR स्कैन करें।",
    spoken: (name, meds) => {
      const lines = meds.map((m) => {
        const slot = LANGUAGES.Hindi.slots;
        const times: string[] = [];
        if (m.timing_grid[0]) times.push(slot.morning);
        if (m.timing_grid[1]) times.push(slot.afternoon);
        if (m.timing_grid[2]) times.push(slot.night);
        return `${m.brand_name}, ${times.join(" और ")}, ${
          m.food_rule === "Before Food" ? "खाली पेट" : "खाना के बाद"
        }, ${m.duration_days} दिन`;
      });
      return `${name} जी, आपको ${lines.length} दवाइयाँ हैं। ${lines.join("। ")}।`;
    },
    slots: { morning: "सुबह", afternoon: "दोपहर", night: "रात" },
  },

  Marathi: {
    greeting: (name) => `नमस्कार ${name},`,
    intro: (name, diagnosis) => `तुमचे डॉक्टर ${CLINIC.doctorName} (${CLINIC.nmc}) यांनी तुमचे परीक्षण केले आहे.`,
    medicineHeader: "औषधे",
    foodBefore: "अनशानी",
    foodAfter: "जेवणानंतर",
    howToTake: (med) => {
      const slot = LANGUAGES.Marathi.slots;
      const times: string[] = [];
      if (med.timing_grid[0]) times.push(slot.morning);
      if (med.timing_grid[1]) times.push(slot.afternoon);
      if (med.timing_grid[2]) times.push(slot.night);
      return `${med.brand_name} — ${times.join(" आणि ")} — ${
        med.food_rule === "Before Food" ? LANGUAGES.Marathi.foodBefore : LANGUAGES.Marathi.foodAfter
      }`;
    },
    duration: (days) => `हे औषध ${days} दिवस घ्या.`,
    footer: "वेळेवर औषध घ्या. काही तक्रार आल्यास लगेच डॉक्टरकडे जा.",
    verifyCta: "दवा घेण्यासाठी फार्मसीमध्ये QR स्कॅन करा.",
    spoken: (name, meds) => {
      const lines = meds.map((m) => {
        const slot = LANGUAGES.Marathi.slots;
        const times: string[] = [];
        if (m.timing_grid[0]) times.push(slot.morning);
        if (m.timing_grid[1]) times.push(slot.afternoon);
        if (m.timing_grid[2]) times.push(slot.night);
        return `${m.brand_name}, ${times.join(" आणि ")}, ${
          m.food_rule === "Before Food" ? "अनशानी" : "जेवणानंतर"
        }, ${m.duration_days} दिवस`;
      });
      return `${name} जी, तुम्हाला ${lines.length} औषधे आहेत. ${lines.join(". ")}.`;
    },
    slots: { morning: "सकाळी", afternoon: "दुपारी", night: "रात्री" },
  },

  Tamil: {
    greeting: (name) => `வணக்கம் ${name},`,
    intro: (name, diagnosis) => `உங்கள் மருத்துவர் ${CLINIC.doctorName} (${CLINIC.nmc}) உங்களை பரிசோதித்துள்ளார்.`,
    medicineHeader: "மருந்துகள்",
    foodBefore: "உணவுக்கு முன்",
    foodAfter: "சாப்பிட்ட பிறகு",
    howToTake: (med) => {
      const slot = LANGUAGES.Tamil.slots;
      const times: string[] = [];
      if (med.timing_grid[0]) times.push(slot.morning);
      if (med.timing_grid[1]) times.push(slot.afternoon);
      if (med.timing_grid[2]) times.push(slot.night);
      return `${med.brand_name} — ${times.join(" மற்றும் ")} — ${
        med.food_rule === "Before Food" ? LANGUAGES.Tamil.foodBefore : LANGUAGES.Tamil.foodAfter
      }`;
    },
    duration: (days) => `இந்த மருந்து ${days} நாட்கள் எடுக்கவும்.`,
    footer: "சரியான நேரத்தில் மருந்து எடுக்கவும். பிரச்சனை இருந்தால் உடனே மருத்துவரை அணுகவும்.",
    verifyCta: "மருந்து பெற ஃபார்மசியில் QR ஸ்கேன் செய்யவும்.",
    spoken: (name, meds) => {
      const lines = meds.map((m) => {
        const slot = LANGUAGES.Tamil.slots;
        const times: string[] = [];
        if (m.timing_grid[0]) times.push(slot.morning);
        if (m.timing_grid[1]) times.push(slot.afternoon);
        if (m.timing_grid[2]) times.push(slot.night);
        return `${m.brand_name}, ${times.join(" மற்றும் ")}, ${
          m.food_rule === "Before Food" ? "உணவுக்கு முன்" : "சாப்பிட்ட பிறகு"
        }, ${m.duration_days} நாட்கள்`;
      });
      return `${name}, உங்களுக்கு ${lines.length} மருந்துகள். ${lines.join(". ")}.`;
    },
    slots: { morning: "காலை", afternoon: "மதியம்", night: "இரவு" },
  },

  Bengali: {
    greeting: (name) => `নমস্কার ${name},`,
    intro: (name, diagnosis) => `আপনার ডাক্তার ${CLINIC.doctorName} (${CLINIC.nmc}) আপনাকে পরীক্ষা করেছেন।`,
    medicineHeader: "ওষুধ",
    foodBefore: "খালি পেটে",
    foodAfter: "খাওয়ার পরে",
    howToTake: (med) => {
      const slot = LANGUAGES.Bengali.slots;
      const times: string[] = [];
      if (med.timing_grid[0]) times.push(slot.morning);
      if (med.timing_grid[1]) times.push(slot.afternoon);
      if (med.timing_grid[2]) times.push(slot.night);
      return `${med.brand_name} — ${times.join(" এবং ")} — ${
        med.food_rule === "Before Food" ? LANGUAGES.Bengali.foodBefore : LANGUAGES.Bengali.foodAfter
      }`;
    },
    duration: (days) => `এই ওষুধ ${days} দিন খাবেন।`,
    footer: "সময়মতো ওষুধ খান। সমস্যা হলে সঙ্গে সঙ্গে ডাক্তারের কাছে যান।",
    verifyCta: "ওষুধ নিতে ফার্মেসিতে QR স্ক্যান করুন।",
    spoken: (name, meds) => {
      const lines = meds.map((m) => {
        const slot = LANGUAGES.Bengali.slots;
        const times: string[] = [];
        if (m.timing_grid[0]) times.push(slot.morning);
        if (m.timing_grid[1]) times.push(slot.afternoon);
        if (m.timing_grid[2]) times.push(slot.night);
        return `${m.brand_name}, ${times.join(" এবং ")}, ${
          m.food_rule === "Before Food" ? "খালি পেটে" : "খাওয়ার পরে"
        }, ${m.duration_days} দিন`;
      });
      return `${name}, আপনার ${lines.length} টি ওষুধ। ${lines.join("। ")}।`;
    },
    slots: { morning: "সকালে", afternoon: "দুপুরে", night: "রাতে" },
  },

  English: {
    greeting: (name) => `Hello ${name},`,
    intro: (name, diagnosis) => `Your doctor ${CLINIC.doctorName} (${CLINIC.nmc}) has examined you.`,
    medicineHeader: "Medicines",
    foodBefore: "on an empty stomach",
    foodAfter: "after food",
    howToTake: (med) => {
      const slot = LANGUAGES.English.slots;
      const times: string[] = [];
      if (med.timing_grid[0]) times.push(slot.morning);
      if (med.timing_grid[1]) times.push(slot.afternoon);
      if (med.timing_grid[2]) times.push(slot.night);
      return `${med.brand_name} — ${times.join(" and ")} — ${
        med.food_rule === "Before Food" ? LANGUAGES.English.foodBefore : LANGUAGES.English.foodAfter
      }`;
    },
    duration: (days) => `Take this medicine for ${days} days.`,
    footer: "Take your medicine on time. If anything feels wrong, meet your doctor immediately.",
    verifyCta: "Scan the QR at the pharmacy to confirm your medicines.",
    spoken: (name, meds) => {
      const lines = meds.map((m) => {
        const slot = LANGUAGES.English.slots;
        const times: string[] = [];
        if (m.timing_grid[0]) times.push(slot.morning);
        if (m.timing_grid[1]) times.push(slot.afternoon);
        if (m.timing_grid[2]) times.push(slot.night);
        return `${m.brand_name}, ${times.join(" and ")}, ${
          m.food_rule === "Before Food" ? "empty stomach" : "after food"
        }, for ${m.duration_days} days`;
      });
      return `Hello ${name}. You have ${lines.length} medicines. ${lines.join(". ")}.`;
    },
    slots: { morning: "morning", afternoon: "afternoon", night: "night" },
  },
};

/** BCP-47 locale for `window.speechSynthesis`. */
export const SPEECH_LOCALES: Record<PatientLanguage, string> = {
  Hindi: "hi-IN",
  Marathi: "mr-IN",
  Tamil: "ta-IN",
  Bengali: "bn-IN",
  English: "en-IN",
};

/**
 * Renders the jargon-free patient message for a prescription.
 * Pure function of the prescription — no LLM, no randomness.
 */
export function renderPatientMessage(
  rx: Pick<Prescription, "patient_name" | "diagnosis" | "medicines" | "language">,
): string {
  const t = LANGUAGES[rx.language];
  const name = rx.patient_name || "Patient";

  const lines: string[] = [];
  lines.push(t.greeting(name));
  lines.push(t.intro(name, rx.diagnosis));
  if (rx.diagnosis) {
    lines.push(`${t.medicineHeader}:`);
  } else {
    lines.push(`${t.medicineHeader}:`);
  }

  rx.medicines.forEach((med, index) => {
    lines.push(`${index + 1}. ${t.howToTake(med)}`);
    lines.push(`   ${t.duration(med.duration_days)}`);
  });

  lines.push(t.footer);

  return lines.join("\n");
}

/** Renders the plainer spoken variant used by the "Listen to Instructions" button. */
export function renderSpokenMessage(
  rx: Pick<Prescription, "patient_name" | "medicines" | "language">,
): string {
  return LANGUAGES[rx.language].spoken(rx.patient_name || "Patient", rx.medicines);
}

/** The one-line clinical summary of a prescription (used in the UI header). */
export function summarise(rx: Pick<Prescription, "diagnosis" | "medicines">): string {
  const grid = rx.medicines.map((m) => `${m.brand_name} ${gridLabel(m.timing_grid)}`);
  return grid.join(" | ");
}

/** Access to the raw per-language strings (used by the template unit test). */
export function languageStrings(lang: PatientLanguage): LanguageStrings {
  return LANGUAGES[lang];
}
