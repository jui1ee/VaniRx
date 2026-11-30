"use client";

import { useEffect, useMemo, useState } from "react";

import { DoctorWorkspace } from "@/components/DoctorWorkspace";
import { PharmacistVerify } from "@/components/PharmacistVerify";
import { WhatsAppSimulator } from "@/components/WhatsAppSimulator";
import type { Capabilities, Prescription } from "@/lib/types";

/**
 * VaniRx — the single mobile-first screen.
 *
 * On a phone the two panes stack; from `lg` up they sit side by side, with
 * the Doctor Workspace on the left and the two read-only panes on the right.
 */

/** The tabs in the right pane. */
type Tab = "whatsapp" | "verify";

/** The main page component. */
export default function HomePage() {
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [prescription, setPrescription] = useState<Prescription | null>(null);
  const [tab, setTab] = useState<Tab>("whatsapp");
  const [origin, setOrigin] = useState("");

  // Capability probe + origin detection.
  useEffect(() => {
    setOrigin(window.location.origin);

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/capabilities", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as Capabilities;
        if (!cancelled) setCapabilities(data);
      } catch {
        // The app still works without the capability probe.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const tabs = useMemo(
    () => [
      { id: "whatsapp" as const, label: "Patient WhatsApp" },
      { id: "verify" as const, label: "Pharmacist Verify" },
    ],
    [],
  );

  return (
    <div className="min-h-dvh bg-slate-50">
      {/* Header */}
      <header className="sticky top-0 z-10 border-b border-clinical-100 bg-clinical-800 text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold tracking-tight">VaniRx</h1>
            <p className="truncate text-xs text-clinical-100">
              Voice to prescription · Indian clinics
            </p>
          </div>
          <div className="hidden shrink-0 text-right text-[11px] text-clinical-100 sm:block">
            <p>Dr. A. Sharma</p>
            <p>NMC #MH-48291</p>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl items-start gap-4 p-4 sm:gap-5 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)] lg:gap-6 lg:px-6 lg:py-6">
        {/* Left pane — Doctor Workspace */}
        <div className="min-w-0">
          <DoctorWorkspace capabilities={capabilities} onApproved={setPrescription} />
        </div>

        {/* Right pane — patient + pharmacist views */}
        <div className="flex min-w-0 flex-col gap-3">
          <div
            role="tablist"
            aria-label="Delivery views"
            className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-card"
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`touch-target flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition ${
                  tab === t.id
                    ? "bg-clinical-600 text-white"
                    : "text-slate-600 hover:bg-clinical-50"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="min-h-[360px]">
            {tab === "whatsapp" ? (
              <WhatsAppSimulator prescription={prescription} origin={origin} />
            ) : (
              <PharmacistVerify prescription={prescription} origin={origin} />
            )}
          </div>
        </div>
      </main>

      <footer className="mx-auto max-w-7xl px-4 pb-8 pt-2 text-center text-xs text-slate-400">
        VaniRx prototype · Not a substitute for clinical judgement.
      </footer>
    </div>
  );
}
