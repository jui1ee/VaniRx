"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { SPEECH_LOCALES } from "@/lib/templates";
import type { Prescription } from "@/lib/types";

/**
 * Patient WhatsApp simulator.
 *
 * Renders the real patient message (from the fixed templates in
 * `lib/templates.ts`), animates the Sent -> Delivered -> Read ticks, offers
 * text-to-speech for the patient's language and links out to WhatsApp.
 */

/** Props for {@link WhatsAppSimulator}. */
export interface WhatsAppSimulatorProps {
  prescription: Prescription | null;
  /** Base origin used to build the verify link. */
  origin: string;
}

/** Tick states in the WhatsApp delivery animation. */
type TickState = "sent" | "delivered" | "read";

/** The WhatsApp simulator component. */
export function WhatsAppSimulator({ prescription, origin }: WhatsAppSimulatorProps) {
  const [tick, setTick] = useState<TickState>("sent");
  const [speaking, setSpeaking] = useState(false);

  /** Tracks the timers so they can be cancelled on unmount. */
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  /** Clears pending timers. */
  const clearTimers = useCallback(() => {
    timersRef.current.forEach((t) => clearTimeout(t));
    timersRef.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  // Restart the delivery animation whenever a new prescription arrives.
  useEffect(() => {
    clearTimers();
    if (!prescription) {
      setTick("sent");
      return;
    }
    setTick("sent");
    timersRef.current.push(
      setTimeout(() => setTick("delivered"), 1000),
      setTimeout(() => setTick("read"), 2500),
    );
  }, [prescription, clearTimers]);

  /** Reads the instructions aloud using the browser speech synthesiser. */
  const speak = useCallback(() => {
    if (!prescription) return;

    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const utterance = new SpeechSynthesisUtterance(
      buildSpokenText(prescription),
    );
    utterance.lang = SPEECH_LOCALES[prescription.language];
    utterance.rate = 0.95;

    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) => v.lang.toLowerCase() === utterance.lang.toLowerCase());
    if (match) utterance.voice = match;

    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);

    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }, [prescription]);

  if (!prescription) {
    return (
      <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
        Approve a prescription to preview the WhatsApp message the patient receives.
      </div>
    );
  }

  const verifyUrl = `${origin.replace(/\/$/, "")}/verify/${prescription.rx_id}?sig=${prescription.signature}`;
  const waLink = `https://wa.me/91${prescription.phone}?text=${encodeURIComponent(
    `${prescription.message}\n\n${verifyUrl}`,
  )}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-card">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-clinical-700">
            Patient WhatsApp · {prescription.language}
          </p>
          <span className="rounded-full bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600">
            {prescription.rx_id}
          </span>
        </div>
        <p className="text-xs text-slate-500">
          To {prescription.patient_name} · +91 {prescription.phone}
        </p>
      </div>

      {/* Chat bubble */}
      <div className="rounded-2xl border border-slate-200 bg-[#ECE5DD] p-3.5 shadow-card">
        <div className="ml-auto max-w-[96%] rounded-2xl rounded-br-sm bg-[#DCF8C6] px-3.5 py-3 shadow-sm sm:max-w-[92%]">
          <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-slate-900">
            {prescription.message}
          </pre>

          <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-slate-500">
            {/* Double tick = delivered, blue double tick = read. */}
            {tick === "sent" ? (
              <span aria-label="Sent">✓</span>
            ) : tick === "delivered" ? (
              <span aria-label="Delivered" className="tick-pop">
                ✓✓
              </span>
            ) : (
              <span aria-label="Read" className="tick-pop text-sky-600">
                ✓✓
              </span>
            )}
            <span>{tick === "sent" ? "Sent" : tick === "delivered" ? "Delivered" : "Read"}</span>
          </div>
        </div>

        {/* The PDF attachment — sent right after the text message. */}
        <div className="ml-auto mt-2 max-w-[96%] sm:max-w-[92%]">
          <a
            href={`/api/pdf/${prescription.rx_id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 rounded-2xl rounded-br-sm border border-slate-200 bg-white p-2.5 shadow-sm hover:bg-slate-50"
          >
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-lg"
            >
              📄
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-900">
                {prescription.rx_id}.pdf
              </span>
              <span className="block text-[11px] text-slate-500">
                Signed prescription · scan the QR to verify
              </span>
            </span>
            <span
              aria-label={prescription.pdf_sent ? "Sent" : "Ready to send"}
              className="ml-auto shrink-0 text-[11px] text-slate-400"
            >
              {prescription.pdf_sent ? "✓✓ Sent" : "PDF"}
            </span>
          </a>
        </div>
      </div>

      {/* Actions */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-card">
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={speak}
            disabled={speaking}
            className="touch-target rounded-xl bg-clinical-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-clinical-700 disabled:opacity-60"
          >
            {speaking ? "🔊 Speaking…" : "🔊 Listen to Instructions"}
          </button>

          <a
            href={waLink}
            target="_blank"
            rel="noopener noreferrer"
            className="touch-target flex items-center justify-center rounded-xl bg-[#25D366] px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-[#1eb355]"
          >
            Open in WhatsApp
          </a>

          <a
            href={`/api/pdf/${prescription.rx_id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="touch-target flex items-center justify-center gap-2 rounded-xl border border-clinical-600 bg-white px-4 py-2.5 text-sm font-semibold text-clinical-700 hover:bg-clinical-50 sm:col-span-2"
          >
            📄 Download Clinic Letterhead PDF
          </a>
        </div>

        <div className="mt-3 border-t border-slate-100 pt-3">
          {prescription.delivery_mode === "simulator_and_deep_link" && (
            <details className="group mb-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900">
              <summary className="cursor-pointer font-semibold">
                WhatsApp local fallback active <span className="font-normal text-amber-700">· details</span>
              </summary>
              <p className="mt-2 border-t border-amber-200 pt-2 text-amber-800">
                WhatsApp token not set — using local fallback (simulator + wa.me deep link).
              </p>
            </details>
          )}
          <p className="mb-1 text-xs font-semibold text-slate-700">Pharmacist verification link</p>
          <a
            href={verifyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block break-all text-xs leading-relaxed text-clinical-700 underline"
          >
            {verifyUrl}
          </a>
        </div>
      </div>
    </div>
  );
}

/**
 * Builds the spoken text locally.
 *
 * The patient message is already jargon-free, so the spoken version simply
 * drops the greeting boilerplate and reads the medicine lines.
 */
function buildSpokenText(rx: Prescription): string {
  const lines = rx.message
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const medicineLines = lines.filter((l) => /^\d+\.\s/.test(l) || /^\d+\s*दिन/.test(l) || /^\d+\s*दिवस/.test(l) || /^\d+\s*நாள/.test(l) || /^\d+\s*দিন/.test(l));

  const body = medicineLines.length ? medicineLines.join(". ") : lines.join(". ");
  return `${rx.patient_name}. ${body}`;
}
