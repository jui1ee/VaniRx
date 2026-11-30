"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MedicineNameInput } from "@/components/MedicineNameInput";
import { useVoiceDictation, DICTATION_LANGUAGES } from "@/hooks/useVoiceDictation";
import { formatMedicineLabel, gridLabel } from "@/lib/parser";
import type {
  Capabilities,
  Medicine,
  ParsedPrescription,
  PatientLanguage,
  Prescription,
} from "@/lib/types";
import { PATIENT_LANGUAGES } from "@/lib/types";

/**
 * Doctor Workspace — the left pane of the app.
 *
 * Owns the four-stage flow: capture -> extract -> confirm -> send.
 */

/** Props for {@link DoctorWorkspace}. */
export interface DoctorWorkspaceProps {
  capabilities: Capabilities | null;
  /** Called when a prescription is approved, so the right pane can show it. */
  onApproved: (rx: Prescription) => void;
}

/** The 4 one-click demo presets. */
export const PRESETS: { label: string; hint: string; transcript: string }[] = [
  {
    label: "Preset 1 — Self-correction",
    hint: "“Dolo 500… actually Dolo 650”",
    transcript:
      "Ramesh ji, viral fever hai. Dolo 500... actually Dolo 650 subah-shaam khane ke baad teen din, aur Pan-D roz subah khali pet paanch din.",
  },
  {
    label: "Preset 2 — Ambiguous drug",
    hint: "“Azithal 250” (misspelt)",
    transcript:
      "Sunita devi ko throat infection hai, Azithal 250 subah ek baar teen din.",
  },
  {
    label: "Preset 3 — Schedule X",
    hint: "Zolpidem-X 10",
    transcript:
      "Vikram ji ko severe insomnia hai, Zolpidem-X 10 raat ko sone se pehle paanch din.",
  },
  {
    label: "Preset 4 — Voice Snippet",
    hint: "“Viral Fever Protocol”",
    transcript:
      "Meera ji ko viral fever hai, Viral Fever Protocol paanch din.",
  },
];

/** The exact copy shown when the capture is too short or empty. */
export const UNCLEAR_MESSAGE = "Audio unclear — hold mic closer and repeat medicine names.";

/** An expandable, keyboard-accessible hint for fields and actions. */
function InfoTip({ label, text }: { label: string; text: string }) {
  return (
    <details className="group relative inline-flex shrink-0 align-middle">
      <summary
        aria-label={`Information: ${label}`}
        title={label}
        className="flex h-5 w-5 cursor-help list-none items-center justify-center rounded-full border border-slate-300 text-[11px] font-bold leading-none text-slate-500 hover:border-clinical-500 hover:text-clinical-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-clinical-600 [&::-webkit-details-marker]:hidden"
      >
        <span aria-hidden="true">i</span>
      </summary>
      <span
        role="note"
        className="absolute right-0 top-full z-50 mt-2 w-56 rounded-lg border border-slate-200 bg-white p-3 text-left text-xs font-normal leading-relaxed text-slate-700 shadow-lg"
      >
        {text}
      </span>
    </details>
  );
}

/** Patient details captured in Step 1. */
interface PatientDetails {
  name: string;
  age: string;
  language: PatientLanguage;
  phone: string;
}

/** Card-level edit state. */
interface CardState {
  brand_name: string;
  generic_name: string;
  strength: string;
  timing_grid: Medicine["timing_grid"];
  food_rule: Medicine["food_rule"];
  duration_days: number;
  schedule_class: Medicine["schedule_class"];
}

/** The Doctor Workspace component. */
export function DoctorWorkspace({ capabilities, onApproved }: DoctorWorkspaceProps) {
  const [patient, setPatient] = useState<PatientDetails>({
    name: "",
    age: "",
    language: "Hindi",
    phone: "",
  });

  const [parsed, setParsed] = useState<ParsedPrescription | null>(null);
  const [cards, setCards] = useState<CardState[]>([]);
  const [status, setStatus] = useState<"idle" | "parsing" | "parsed" | "approving" | "done">("idle");
  const [notice, setNotice] = useState<{ kind: "info" | "warn" | "error" | "success"; text: string } | null>(null);
  const [manualTranscript, setManualTranscript] = useState("");
  const [showPrint, setShowPrint] = useState(false);
  const [expandedCard, setExpandedCard] = useState<number | null>(null);
  const [activeStep, setActiveStep] = useState<"capture" | "parse" | "confirm" | "send">("capture");

  /**
   * The language the doctor dictates in.
   *
   * This is the RECOGNITION language (what the mic hears), which is
   * independent of the patient's message language below. Hard-coding it to
   * English is why only English was ever recognised.
   */
  const [dictationLang, setDictationLang] = useState<string>("en-IN");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);

  const wisprEnabled = capabilities?.wispr ?? false;

  /** Handles the end of a capture: parse the transcript. */
  const handleComplete = useCallback(async (transcript: string) => {
    setManualTranscript(transcript);
    setStatus("parsing");
    setNotice(null);

    try {
      const res = await fetch("/api/parse-rx", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          transcript,
          patient_name: patient.name,
          age: patient.age,
          language: patient.language,
          phone: patient.phone,
        }),
      });

      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))) as { detail?: string };
        setStatus("idle");
        setNotice({ kind: "error", text: detail.detail ?? "Could not parse that dictation." });
        return;
      }

      const data = (await res.json()) as { prescription: ParsedPrescription };
      const result = data.prescription;

      setParsed(result);
      setCards(
        result.medicines.map((m) => ({
          brand_name: m.brand_name,
          generic_name: m.generic_name,
          strength: m.strength,
          timing_grid: m.timing_grid,
          food_rule: m.food_rule,
          duration_days: m.duration_days,
          schedule_class: m.schedule_class,
        })),
      );
      setStatus("parsed");

      if (result.fell_back && result.warnings?.length) {
        setNotice({ kind: "warn", text: result.warnings[0] });
      }
    } catch {
      setStatus("idle");
      setNotice({ kind: "error", text: "Network error while parsing. Is the server running?" });
    }
  }, [patient.name, patient.age, patient.language, patient.phone]);

  /** Keeps the doctor on Capture so they can review the transcript before parsing. */
  const handleRecordingComplete = useCallback((transcript: string) => {
    setManualTranscript(transcript);
    setParsed(null);
    setCards([]);
    setStatus("idle");
    setNotice(null);
  }, []);

  /** Handles a capture that was too short or produced nothing. */
  const handleTooShort = useCallback(() => {
    setStatus("idle");
    setNotice({ kind: "error", text: UNCLEAR_MESSAGE });
  }, []);

  const dictation = useVoiceDictation({
    wisprEnabled,
    lang: dictationLang,
    wisprLanguage: dictationLang,
    onComplete: handleRecordingComplete,
    onTooShort: handleTooShort,
    minDurationMs: 1500,
  });

  /** Draws the live waveform on the canvas while recording. */
  useEffect(() => {
    if (!dictation.isRecording) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    const draw = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        const amplitude = dictation.readWaveform();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#0F766E";

        const bars = 40;
        const barWidth = canvas.width / bars;
        for (let i = 0; i < bars; i++) {
          // A simple decaying wave so the bar looks alive even when the
          // analyser has no real data (e.g. Wispr streaming).
          const t = Date.now() / 200 + i * 0.6;
          const synthetic = (Math.sin(t) + 1) / 2;
          const height = Math.max(3, (0.25 + amplitude * 0.75) * synthetic * canvas.height * 0.85);
          const x = i * barWidth + barWidth * 0.2;
          const y = (canvas.height - height) / 2;
          ctx.fillRect(x, y, barWidth * 0.6, height);
        }
      }
      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [dictation]);

  /** Loads a demo preset: fills the form and parses the transcript. */
  const loadPreset = useCallback(
    async (preset: (typeof PRESETS)[number]) => {
      setPatient((p) => ({
        name: p.name || "Ramesh Kumar",
        age: p.age || "42",
        language: p.language,
        phone: p.phone || "9876543210",
      }));
      setManualTranscript(preset.transcript);
      await handleComplete(preset.transcript);
    },
    [handleComplete],
  );

  /** Parses the manually edited transcript. */
  const parseManual = useCallback(async () => {
    const text = manualTranscript.trim();
    if (!text) {
      setNotice({ kind: "error", text: UNCLEAR_MESSAGE });
      return;
    }
    await handleComplete(text);
  }, [manualTranscript, handleComplete]);

  /** Updates one field of a prescription card. */
  const updateCard = useCallback((index: number, patch: Partial<CardState>) => {
    setCards((prev) =>
      prev.map((card, i) => (i === index ? { ...card, ...patch } : card)),
    );
  }, []);

  /** Edited brand text must be re-confirmed from a suggestion. */
  const editMedicineBrand = useCallback((index: number, brandName: string) => {
    updateCard(index, { brand_name: brandName });
    setParsed((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        medicines: prev.medicines.map((medicine, i) =>
          i === index
            ? { ...medicine, brand_name: brandName, needs_verification: true, alternatives: [] }
            : medicine,
        ),
      };
    });
  }, [updateCard]);

  /** Toggles one slot of the morning/afternoon/night grid. */
  const toggleSlot = useCallback((index: number, slot: number) => {
    setCards((prev) =>
      prev.map((card, i) => {
        if (i !== index) return card;
        const grid: Medicine["timing_grid"] = [...card.timing_grid] as Medicine["timing_grid"];
        grid[slot] = grid[slot] ? 0 : 1;
        return { ...card, timing_grid: grid };
      }),
    );
  }, []);

  /** Applies a replacement chip to an unverified card. */
  const applyAlternative = useCallback(
    (index: number, alternative: Medicine["alternatives"][number]) => {
      setCards((prev) =>
        prev.map((card, i) =>
          i === index
            ? {
                ...card,
                brand_name: alternative.brand_name,
                generic_name: alternative.generic_name,
                strength: alternative.strength,
                schedule_class: alternative.schedule_class,
              }
            : card,
        ),
      );
      // Mark the row as confirmed in the parsed result too.
      setParsed((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          medicines: prev.medicines.map((m, i) =>
            i === index
              ? {
                  ...m,
                  brand_name: alternative.brand_name,
                  generic_name: alternative.generic_name,
                  strength: alternative.strength,
                  schedule_class: alternative.schedule_class,
                  needs_verification: false,
                  match_score: alternative.score,
                }
              : m,
          ),
        };
      });
    },
    [],
  );

  /** True when any card still needs verification. */
  const hasUnverified = useMemo(() => {
    if (!parsed) return false;
    return parsed.medicines.some((m, i) => m.needs_verification && i < cards.length);
  }, [parsed, cards.length]);

  /** True when any card is a Schedule X drug. */
  const hasScheduleX = useMemo(() => cards.some((c) => c.schedule_class === "Schedule X"), [cards]);

  /** Approves + sends the prescription. */
  const approve = useCallback(async () => {
    if (!parsed || hasUnverified) return;
    setStatus("approving");
    setNotice(null);

    const medicines: Medicine[] = cards.map((card, i) => {
      const source = parsed.medicines[i];
      return {
        ...source,
        brand_name: card.brand_name,
        generic_name: card.generic_name,
        strength: card.strength,
        timing_grid: card.timing_grid,
        food_rule: card.food_rule,
        duration_days: card.duration_days,
        schedule_class: card.schedule_class,
        needs_verification: false,
        alternatives: [],
      };
    });

    // A card the doctor added by hand has no parsed source: it must still
    // carry a usable dosage string.
    for (const med of medicines) {
      if (!med.dosage) {
        const total = med.timing_grid.reduce((a, b) => a + b, 0);
        med.dosage = total === 0 ? "—" : total === 1 ? "1 tablet" : `1 tablet × ${total} times`;
      }
    }

    try {
      const res = await fetch("/api/prescriptions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          patient_name: patient.name,
          age: patient.age,
          language: patient.language,
          phone: patient.phone,
          diagnosis: parsed.diagnosis,
          medicines,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        prescription?: Prescription;
        error?: string;
        detail?: string;
        pdfSent?: boolean;
        deliveryMode?: string;
      };

      if (!res.ok || !data.prescription) {
        setStatus("parsed");
        setNotice({
          kind: "error",
          text: data.detail ?? data.error ?? "Could not save the prescription.",
        });
        return;
      }

      setStatus("done");
      setNotice({
        kind: "success",
        text: `Rx #${data.prescription.rx_id} sent to ${data.prescription.patient_name} on WhatsApp${
          data.pdfSent ? " (text + signed PDF)" : ""
        }`,
      });
      onApproved(data.prescription);
    } catch {
      setStatus("parsed");
      setNotice({ kind: "error", text: "Network error while saving the prescription." });
    }
  }, [parsed, cards, hasUnverified, patient, onApproved]);

  const canApprove =
    parsed !== null &&
    cards.length > 0 &&
    !hasUnverified &&
    status !== "approving" &&
    // A card with no brand name cannot be dispensed.
    cards.every((c) => c.brand_name.trim().length > 0);

  const canContinueToConfirm = parsed !== null && cards.length > 0;

  useEffect(() => {
    if (status === "parsing") setActiveStep("parse");
    if (status === "done") setActiveStep("send");
  }, [status]);

  /* ------------------------------------------------------------------ */
  /* Render                                                             */
  /* ------------------------------------------------------------------ */

  /** The 4 stages of the flow, for the progress strip. */
  const stages = [
    {
      id: "capture",
      label: "Capture",
      done: manualTranscript.trim().length > 0 || status !== "idle",
      available: true,
    },
    {
      id: "parse",
      label: "Extract & Confirm",
      done: canContinueToConfirm,
      available: manualTranscript.trim().length > 0 || status !== "idle",
    },
    {
      id: "confirm",
      label: "Confirm Rx",
      done: status === "done",
      available: canContinueToConfirm,
    },
    { id: "send", label: "Send", done: status === "done", available: status === "done" },
  ] as const;

  return (
    <section className="flex flex-col gap-3" aria-label="Doctor Workspace">
      {/* Progress strip */}
      <ol className="flex items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 py-3 shadow-card">
        {stages.map((stage, i) => (
          <li key={stage.id} className="flex flex-1 items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveStep(stage.id)}
              disabled={!stage.available}
              aria-current={activeStep === stage.id ? "step" : undefined}
              className={`flex min-w-0 items-center gap-1.5 rounded-lg px-1 py-1 text-left transition disabled:cursor-not-allowed ${
                activeStep === stage.id
                  ? "text-clinical-800"
                  : stage.done
                    ? "text-slate-600 hover:bg-slate-50"
                    : "text-slate-400"
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  activeStep === stage.id
                    ? "bg-clinical-700 text-white ring-4 ring-clinical-50"
                    : stage.done
                      ? "bg-clinical-100 text-clinical-800"
                      : "bg-slate-100 text-slate-400"
                }`}
              >
                {stage.done && activeStep !== stage.id ? "✓" : i + 1}
              </span>
              <span className="truncate text-[11px] font-semibold">{stage.label}</span>
            </button>
            {i < stages.length - 1 && (
              <span
                aria-hidden="true"
                className={`ml-auto h-px flex-1 ${stage.done ? "bg-clinical-300" : "bg-slate-200"}`}
              />
            )}
          </li>
        ))}
      </ol>

      {/* Capability notices */}
      {capabilities && (!capabilities.wispr || !capabilities.anthropic) && (
        <details className="group rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold marker:content-none">
            <span>Local fallbacks active</span>
            <span className="text-[11px] font-medium text-amber-700 group-open:hidden">Details +</span>
            <span className="hidden text-[11px] font-medium text-amber-700 group-open:inline">Hide −</span>
          </summary>
          <div className="mt-2 space-y-1 border-t border-amber-200 pt-2 text-amber-800">
            {!capabilities.wispr && (
              <p>Wispr key not set — using local fallback (browser speech recognition).</p>
            )}
            {!capabilities.anthropic && (
              <p>Anthropic key not set — using local fallback (deterministic parser).</p>
            )}
          </div>
        </details>
      )}
      {dictation.error && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {dictation.error}
        </p>
      )}

      {/* Step 1 — patient details */}
      {activeStep === "capture" && (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-clinical-700">Step 1 of 4</p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight text-slate-900">Patient &amp; capture</h2>
            <p className="mt-1 text-xs text-slate-500">Enter patient details, then dictate or type the prescription.</p>
          </div>
          <span className="rounded-full bg-clinical-50 px-2.5 py-1 text-[11px] font-semibold text-clinical-700">Capture</span>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          <div>
            <div className="mb-1 flex items-center gap-1">
              <label htmlFor="patient-name" className="text-xs font-medium text-slate-600">Patient Name</label>
              <InfoTip label="Patient name" text="The name is included in the prescription and patient message." />
            </div>
            <input
              id="patient-name"
              className="touch-target w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-clinical-600 focus:ring-2 focus:ring-clinical-100"
              value={patient.name}
              onChange={(e) => setPatient((p) => ({ ...p, name: e.target.value }))}
              placeholder="Ramesh Kumar"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center gap-1">
              <label htmlFor="patient-age" className="text-xs font-medium text-slate-600">Age</label>
              <InfoTip label="Patient age" text="Enter the patient's age in years." />
            </div>
            <input
              id="patient-age"
              className="touch-target w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-clinical-600 focus:ring-2 focus:ring-clinical-100"
              value={patient.age}
              inputMode="numeric"
              onChange={(e) => setPatient((p) => ({ ...p, age: e.target.value }))}
              placeholder="42"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center gap-1">
              <label htmlFor="patient-language" className="text-xs font-medium text-slate-600">Preferred Language</label>
              <InfoTip label="Patient language" text="Chooses the language used for the patient's medicine instructions. It does not change the microphone language." />
            </div>
            <select
              id="patient-language"
              className="touch-target w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-clinical-600 focus:ring-2 focus:ring-clinical-100"
              value={patient.language}
              onChange={(e) =>
                setPatient((p) => ({ ...p, language: e.target.value as PatientLanguage }))
              }
            >
              {PATIENT_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="mb-1 flex items-center gap-1">
              <label htmlFor="patient-phone" className="text-xs font-medium text-slate-600">WhatsApp Number</label>
              <InfoTip label="WhatsApp number" text="Enter the patient's 10-digit mobile number. It is used to prepare the WhatsApp delivery." />
            </div>
            <input
              id="patient-phone"
              className="touch-target w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-clinical-600 focus:ring-2 focus:ring-clinical-100"
              value={patient.phone}
              inputMode="numeric"
              maxLength={10}
              onChange={(e) =>
                setPatient((p) => ({ ...p, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))
              }
              placeholder="9876543210"
            />
          </div>
        </div>

        {/* Dictation language — the mic only hears the selected language */}
        <div className="mt-4 border-t border-slate-100 pt-4">
          <div className="mb-1 flex items-center gap-1">
            <label htmlFor="dictation-language" className="text-xs font-medium text-slate-600">Dictation language</label>
            <InfoTip label="Dictation language" text="This selects the spoken language the microphone should recognise. It is separate from the language used for patient instructions." />
          </div>
            <select
              id="dictation-language"
              className="touch-target mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-clinical-600 focus:ring-2 focus:ring-clinical-100"
              value={dictationLang}
              onChange={(e) => {
                setDictationLang(e.target.value);
                setManualTranscript("");
                setNotice(null);
              }}
              disabled={dictation.isRecording}
            >
              {DICTATION_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label} — {l.hint}
                </option>
              ))}
            </select>
        </div>

        {/* Hold-to-dictate button */}
        <div className="mt-4 rounded-xl bg-slate-50 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Dictate one medicine and its timing at a time</span>
            <InfoTip
              label="Dictation tips"
              text="Say a medicine name and its time, then connect it to the next medicine with “and” (Hindi: “aur”; Marathi: “aani”). For example: “Dolo 650 in the morning and Pan-D in the afternoon and Cetirizine at night.” Check and correct the transcript below before parsing."
            />
          </div>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              void dictation.start();
            }}
            onPointerUp={() => void dictation.stop()}
            onPointerLeave={() => void dictation.stop()}
            onPointerCancel={() => void dictation.stop()}
            onContextMenu={(e) => e.preventDefault()}
            aria-pressed={dictation.isRecording}
            className={`touch-target w-full rounded-2xl px-4 py-5 text-center text-base font-semibold transition ${
              dictation.isRecording
                ? "mic-pulse bg-clinical-700 text-white"
                : "bg-clinical-600 text-white hover:bg-clinical-700 active:bg-clinical-800"
            }`}
          >
            {dictation.isRecording ? "Recording… release to review transcript" : "Hold to Dictate Rx"}
          </button>

          {dictation.isRecording && (
            <div className="mt-3 rounded-lg border border-clinical-100 bg-clinical-50 p-3">
              <canvas
                ref={canvasRef}
                width={480}
                height={64}
                className="h-16 w-full"
                aria-label="Live waveform"
              />
              <p className="mt-1 text-xs text-clinical-800">
                {(dictation.durationMs / 1000).toFixed(1)}s
                {dictation.wisprActive ? " · Wispr streaming" : ""}
              </p>
              {dictation.transcript && (
                <p className="mt-2 max-h-24 overflow-y-auto text-sm text-slate-700 scroll-thin">
                  {dictation.transcript}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Transcript fallback box */}
        <div className="mt-4">
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <div className="flex items-center gap-1">
              <label htmlFor="prescription-transcript" className="block text-xs font-medium text-slate-600">
                Transcript{" "}
                {dictation.unsupported
                  ? "(speech unsupported — type below)"
                  : dictation.permissionDenied
                    ? "(mic blocked — type below)"
                    : "(editable)"}
              </label>
              <InfoTip
                label="Editable transcript"
                text="Review the recognized text before parsing. Correct medicine names, add missing medicines, or fix their timing here."
              />
            </div>
            <span className="text-[11px] text-slate-400">⌘/Ctrl + Enter to parse</span>
          </div>
          <textarea
            id="prescription-transcript"
            className={`w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 ${
              dictation.unsupported || dictation.permissionDenied
                ? "min-h-28 border-amber-300 bg-amber-50/50 focus:border-amber-500 focus:ring-amber-100"
                : "min-h-20 border-slate-300 focus:border-clinical-600 focus:ring-clinical-100"
            }`}
            value={manualTranscript}
            onChange={(e) => setManualTranscript(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void parseManual();
              }
            }}
            placeholder="e.g. Ramesh ji, viral fever hai. Dolo 650 subah-shaam…"
          />
          <button
            type="button"
            onClick={() => void parseManual()}
            disabled={status === "parsing"}
            className="touch-target mt-2 w-full rounded-lg border border-clinical-600 bg-white px-4 py-2 text-sm font-semibold text-clinical-700 hover:bg-clinical-50 disabled:opacity-50"
          >
            {status === "parsing" ? "Parsing…" : "Parse transcript"}
          </button>
        </div>

        {/* Demo presets */}
        <details className="group mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-slate-700">Demo presets <span className="font-normal text-slate-400">· optional</span></summary>
          <div className="mt-2 grid gap-2 border-t border-slate-200 pt-2 sm:grid-cols-2">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => void loadPreset(preset)}
                className="touch-target rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs hover:border-clinical-400 hover:bg-clinical-50"
              >
                <span className="block font-semibold text-clinical-800">{preset.label}</span>
                <span className="block text-slate-500">{preset.hint}</span>
              </button>
            ))}
          </div>
        </details>

      </div>
      )}

      {activeStep === "parse" && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-clinical-700">Step 2 of 4</p>
              <h2 className="mt-1 text-lg font-semibold tracking-tight text-slate-900">Extract and confirm medicines</h2>
              <p className="mt-1 text-xs text-slate-500">Choose a suggested match for unclear medicine names, then continue to review the prescription.</p>
            </div>
            <span className="rounded-full bg-clinical-50 px-2.5 py-1 text-[11px] font-semibold text-clinical-700">Extract &amp; Confirm</span>
          </div>
          {status === "parsing" ? (
            <div role="status" className="rounded-xl border border-clinical-100 bg-clinical-50 p-4 text-sm text-clinical-800">
              Extracting medicines from the transcript…
            </div>
          ) : parsed ? (
            <div className="space-y-3 rounded-xl border border-clinical-100 bg-clinical-50/70 p-4">
              <div className="flex items-center gap-1">
                <p className="text-sm font-semibold text-clinical-900">Extraction complete</p>
                <InfoTip
                  label="Medicine matches"
                  text="Green text means the medicine matched the formulary. For an amber match, choose the correct “Did you mean?” option here. Review dose and editable details in the next step before approving."
                />
              </div>
              {parsed.diagnosis && <p className="text-sm text-slate-700">Diagnosis: {parsed.diagnosis}</p>}
              {parsed.medicines.length > 0 ? (
                <ul className="space-y-2">
                  {parsed.medicines.map((medicine, index) => (
                    <li key={`${medicine.brand_name}-${index}`} className="rounded-lg bg-white px-3 py-2 text-sm">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium text-slate-800">{medicine.brand_name} {medicine.strength}</span>
                        <span className="text-xs text-slate-500">{medicine.dosage || "Review dosage"}</span>
                      </div>
                      {medicine.needs_verification && medicine.alternatives.length > 0 ? (
                        <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5">
                          <p className="mb-2 text-xs font-semibold text-amber-900">Did you mean one of these?</p>
                          <div className="flex flex-wrap gap-2">
                            {medicine.alternatives.map((alternative) => (
                              <button
                                key={alternative.brand_name}
                                type="button"
                                onClick={() => applyAlternative(index, alternative)}
                                className="touch-target rounded-full border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                              >
                                {alternative.brand_name} · {alternative.generic_name} {alternative.strength}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : medicine.needs_verification ? (
                        <p className="mt-2 text-xs font-semibold text-amber-800">No close match found. You can edit the transcript or choose a brand suggestion in the next step.</p>
                      ) : (
                        <p className="mt-2 text-xs font-semibold text-clinical-700">Medicine match confirmed</p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-amber-800">No medicine was extracted. Return to Capture to edit the transcript.</p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">
              <p>Review the transcript from Capture, then parse it to extract the medicines.</p>
              {manualTranscript.trim() && (
                <p className="mt-3 rounded-lg bg-white p-3 text-xs leading-relaxed text-slate-700">
                  {manualTranscript}
                </p>
              )}
            </div>
          )}
          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setActiveStep("capture")}
              className="touch-target rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span aria-hidden="true">←</span> Capture
            </button>
            {parsed && cards.length > 0 ? (
              <div className="flex flex-col items-end gap-2">
                {hasUnverified && (
                  <p className="max-w-56 text-right text-xs text-amber-700">
                    Resolve any remaining medicine matches in Confirm Rx before sending.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setActiveStep("confirm")}
                  disabled={!canContinueToConfirm}
                  className="touch-target rounded-xl bg-clinical-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-clinical-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  Continue to Confirm Rx <span aria-hidden="true">→</span>
                </button>
              </div>
            ) : parsed ? (
              <button
                type="button"
                onClick={() => setActiveStep("capture")}
                className="touch-target rounded-xl bg-clinical-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-clinical-700"
              >
                Edit transcript <span aria-hidden="true">→</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void parseManual()}
                disabled={status === "parsing" || !manualTranscript.trim()}
                className="touch-target rounded-xl bg-clinical-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-clinical-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {status === "parsing" ? "Extracting…" : "Parse transcript"}
                <span aria-hidden="true"> →</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Notice banner */}
      {notice && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-sm font-medium ${
            notice.kind === "success"
              ? "border border-green-300 bg-green-50 text-green-800"
              : notice.kind === "error"
                ? "border border-red-300 bg-red-50 text-red-800"
                : notice.kind === "warn"
                  ? "border border-amber-300 bg-amber-50 text-amber-800"
                  : "border border-slate-200 bg-white text-slate-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Step 3 — prescription confirmation */}
      {activeStep === "confirm" && parsed && cards.length > 0 && (
        <div id="medicine-review" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-5">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-clinical-700">Step 3 of 4</p>
          <div className="mb-1 mt-1 flex items-center gap-1">
            <h2 className="text-lg font-semibold tracking-tight text-slate-900">Confirm prescription</h2>
            <InfoTip
              label="Review and edit medicines"
              text="Tap M, A, or N to change dose times. The food button and duration are editable. Use Edit details to change the medicine name, generic, strength, or schedule class."
            />
          </div>
          {parsed.diagnosis && (
            <p className="mb-3 text-sm text-slate-700">
              <span className="font-medium text-slate-500">Diagnosis:</span> {parsed.diagnosis}
            </p>
          )}

          {/* Nothing was recognised — offer a way out instead of a dead end. */}
          {parsed.medicines.length === 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">
                No medicine could be read from that dictation.
              </p>
              <p className="mt-1 text-xs text-amber-800">
                The brand names are usually the hard part — the speech engine
                lower-cases them. Edit the transcript above and type the brand
                names exactly as printed on the pack (for example{" "}
                <span className="font-semibold">Dolo 650</span> or{" "}
                <span className="font-semibold">Pan-D</span>), then press Parse
                transcript.
              </p>
            </div>
          )}

          <div className="space-y-3">
            {cards.map((card, index) => {
              const source = parsed.medicines[index];
              const unverified = source?.needs_verification;
              const isX = card.schedule_class === "Schedule X";

              return (
                <article
                  // The key MUST NOT include the brand name: the brand name
                  // changes on every keystroke, and a changing key remounts
                  // the whole card, which drops focus from the input and
                  // sends the caret back to the start. The index is stable
                  // for the lifetime of the prescription.
                  key={`medicine-${index}`}
                  className={`rounded-lg border p-3 ${
                    unverified
                      ? "border-amber-300 bg-amber-50"
                      : isX
                        ? "border-red-300 bg-red-50/40"
                        : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {formatMedicineLabel({
                          ...source,
                          ...card,
                        } as Medicine)}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {card.generic_name || "—"} {card.strength || ""}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      {unverified && (
                        <span className="rounded-full bg-amber-500 px-2 py-1 text-[11px] font-bold text-white">
                          Verify Drug
                        </span>
                      )}
                      {isX && (
                        <span className="rounded-full bg-red-600 px-2 py-1 text-[11px] font-bold text-white">
                          Schedule X
                        </span>
                      )}
                      {!unverified && !isX && (
                        <span className="rounded-full bg-clinical-100 px-2 py-1 text-[11px] font-bold text-clinical-800">
                          Verified
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Timing grid */}
                  <div className="mt-3">
                    <div className="mb-1.5 flex items-center gap-1">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        Morning · Afternoon · Night
                      </p>
                      <InfoTip
                        label="Dose timing"
                        text="Tap M for morning, A for afternoon, and N for night. Active slots are highlighted; the 1-0-1 code means morning and night."
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      {(["M", "A", "N"] as const).map((label, slot) => (
                        <button
                          key={label}
                          type="button"
                          aria-label={`Toggle ${label} dose`}
                          aria-pressed={card.timing_grid[slot] === 1}
                          onClick={() => toggleSlot(index, slot)}
                          className={`touch-target w-11 rounded-lg border text-sm font-bold transition ${
                            card.timing_grid[slot]
                              ? "border-clinical-600 bg-clinical-600 text-white"
                              : "border-slate-300 bg-white text-slate-400"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                      <span className="ml-1 rounded-md bg-slate-200 px-2 py-1 font-mono text-xs font-bold text-slate-700">
                        {gridLabel(card.timing_grid)}
                      </span>
                    </div>
                  </div>

                  {/* Food + duration */}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Food timing: ${card.food_rule}. Click to switch`}
                      onClick={() =>
                        updateCard(index, {
                          food_rule: card.food_rule === "Before Food" ? "After Food" : "Before Food",
                        })
                      }
                      className={`touch-target rounded-lg px-3 py-2 text-xs font-semibold ${
                        card.food_rule === "Before Food"
                          ? "bg-slate-800 text-white"
                          : "bg-clinical-100 text-clinical-800"
                      }`}
                    >
                      {card.food_rule}
                    </button>
                    <InfoTip
                      label="Food timing"
                      text="Click to switch between Before Food and After Food."
                    />

                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <label htmlFor={`duration-${index}`}>Duration</label>
                      <input
                        id={`duration-${index}`}
                        className="touch-target w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                        type="number"
                        min={1}
                        max={90}
                        value={card.duration_days}
                        onChange={(e) =>
                          updateCard(index, {
                            duration_days: Math.max(1, Math.min(90, Number(e.target.value) || 1)),
                          })
                        }
                      />
                      days
                      <InfoTip
                        label="Course duration"
                        text="Change how many days this medicine should be taken."
                      />
                    </div>

                    <div className="ml-auto flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-expanded={expandedCard === index}
                        onClick={() => setExpandedCard(expandedCard === index ? null : index)}
                        className="touch-target rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {expandedCard === index ? "Done editing" : "Edit details"}
                      </button>
                      <InfoTip
                        label="Editable medicine details"
                        text="Open Edit details to change the brand name, generic name, strength, or schedule class. Brand-name suggestions appear as you type."
                      />
                    </div>
                  </div>

                  {expandedCard === index && (
                    <div className="mt-3 grid gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2">
                      <p className="text-xs text-slate-500 sm:col-span-2">
                        These fields are editable. Pick a brand suggestion to fill its formulary details.
                      </p>
                      {/* The type-ahead field keeps its own DOM node, so the
                          caret never jumps while the doctor types. */}
                      <MedicineNameInput
                        value={card.brand_name}
                        onChange={(value) => editMedicineBrand(index, value)}
                        onPick={(s) => {
                          updateCard(index, {
                            brand_name: s.brand_name,
                            generic_name: s.generic_name,
                            strength: s.strength,
                            schedule_class: s.schedule_class,
                          });
                          setParsed((prev) => {
                            if (!prev) return prev;
                            return {
                              ...prev,
                              medicines: prev.medicines.map((medicine, i) =>
                                i === index
                                  ? {
                                      ...medicine,
                                      brand_name: s.brand_name,
                                      generic_name: s.generic_name,
                                      strength: s.strength,
                                      schedule_class: s.schedule_class,
                                      needs_verification: false,
                                      match_score: s.score,
                                      alternatives: [],
                                    }
                                  : medicine,
                              ),
                            };
                          });
                        }}
                        label="Brand name"
                      />
                      <label className="block text-xs text-slate-600">
                        Generic name
                        <input
                          className="touch-target mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                          value={card.generic_name}
                          onChange={(e) => updateCard(index, { generic_name: e.target.value })}
                        />
                      </label>
                      <label className="block text-xs text-slate-600">
                        Strength
                        <input
                          className="touch-target mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                          value={card.strength}
                          onChange={(e) => updateCard(index, { strength: e.target.value })}
                        />
                      </label>
                      <label className="block text-xs text-slate-600">
                        Schedule class
                        <select
                          className="touch-target mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                          value={card.schedule_class}
                          onChange={(e) =>
                            updateCard(index, {
                              schedule_class: e.target.value as Medicine["schedule_class"],
                            })
                          }
                        >
                          <option value="OTC">OTC</option>
                          <option value="H">H</option>
                          <option value="H1">H1</option>
                          <option value="Schedule X">Schedule X</option>
                        </select>
                      </label>
                    </div>
                  )}

                </article>
              );
            })}
          </div>

          {/* Add a medicine the dictation missed */}
          <button
            type="button"
            onClick={() => {
              setCards((prev) => [
                ...prev,
                {
                  brand_name: "",
                  generic_name: "",
                  strength: "",
                  timing_grid: [1, 0, 0],
                  food_rule: "After Food",
                  duration_days: 3,
                  schedule_class: "H",
                },
              ]);
              setExpandedCard(cards.length);
            }}
            className="touch-target mt-3 w-full rounded-lg border border-dashed border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:border-clinical-400 hover:bg-clinical-50 hover:text-clinical-700"
          >
            + Add another medicine
          </button>

          {/* Schedule X banner */}
          {hasScheduleX && (
            <div className="mt-4 rounded-xl border border-red-400 bg-red-50 p-3">
              <p className="text-sm font-bold text-red-800">
                Schedule X Drug — Print slip and add physical wet signature
              </p>
              <button
                type="button"
                onClick={() => setShowPrint((v) => !v)}
                className="touch-target mt-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
              >
                {showPrint ? "Hide print view" : "Print 58mm slip"}
              </button>
            </div>
          )}

          {/* Thermal print preview */}
          {showPrint && hasScheduleX && (
            <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
              <div className="thermal-slip mx-auto rounded bg-white p-3">
                <p className="text-center font-bold">SHARMA CLINIC</p>
                <p className="text-center">Dr. A. Sharma, NMC #MH-48291</p>
                <p className="mt-2 border-t border-dashed border-slate-400 pt-1">
                  Rx: {patient.name || "-"} ({patient.age || "-"})
                </p>
                <p className="mt-1">Dt: {new Date().toLocaleDateString("en-IN")}</p>
                {cards.map((card, i) => (
                  <p key={i} className="mt-1">
                    {i + 1}. {card.brand_name} {gridLabel(card.timing_grid)} ·{" "}
                    {card.food_rule === "Before Food" ? "B/F" : "A/F"} · {card.duration_days}D
                  </p>
                ))}
                <p className="mt-2 border-t border-dashed border-slate-400 pt-1">
                  Schedule X — wet signature required
                </p>
                <div className="thermal-hide mt-2 text-center">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="rounded bg-slate-800 px-3 py-1 text-white"
                  >
                    Print
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Approve */}
          <button
            type="button"
            onClick={() => void approve()}
            disabled={!canApprove}
            className="touch-target mt-4 w-full rounded-xl bg-clinical-600 px-4 py-3 text-sm font-bold text-white hover:bg-clinical-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {status === "approving" ? "Sending…" : "Approve and Send"}
          </button>
          {hasUnverified && (
            <p className="mt-2 text-center text-xs text-amber-700">
              Confirm every amber medicine before approving.
            </p>
          )}
          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setActiveStep("parse")}
              className="touch-target rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span aria-hidden="true">←</span> Medicines
            </button>
            <span className="text-right text-xs text-slate-500">
              Approve and send using the button above
            </span>
          </div>
        </div>
      )}

      {activeStep === "send" && status === "done" && (
        <div className="rounded-2xl border border-clinical-100 bg-white p-5 shadow-card">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-clinical-700">Step 4 of 4</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight text-slate-900">Prescription sent</h2>
          <p className="mt-2 text-sm text-slate-600">
            The prescription is ready in the Patient WhatsApp preview. Use the preview actions to listen, open WhatsApp, or download the clinic PDF.
          </p>
          <div className="mt-4 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setActiveStep("confirm")}
              className="touch-target rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span aria-hidden="true">←</span> Back to Confirm Rx
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
