"use client";

import { useCallback, useEffect, useState } from "react";

import { gridLabel } from "@/lib/parser";
import type { Prescription } from "@/lib/types";

/**
 * Standalone pharmacist verification view.
 *
 * A pharmacist scans the QR code with a normal mobile browser — no login, no
 * app install — and lands here. The `sig` query parameter is validated by the
 * server with a constant-time HMAC comparison.
 */

/** Verification states. */
type VerifyState = "loading" | "valid" | "invalid" | "missing";

/** Props for {@link VerifyClient}. */
export interface VerifyClientProps {
  /** The prescription id from the route. */
  rxId: string;
}

/** The verification view component. */
export default function VerifyClient({ rxId }: VerifyClientProps) {
  const [state, setState] = useState<VerifyState>("loading");
  const [rx, setRx] = useState<Prescription | null>(null);
  const [locking, setLocking] = useState(false);

  /** Fetches the prescription from the API. */
  const load = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const sig = new URLSearchParams(window.location.search).get("sig") ?? "";
      const res = await fetch(`/api/verify/${id}?sig=${encodeURIComponent(sig)}`, {
        cache: "no-store",
      });

      if (res.status === 404) {
        setState("missing");
        return;
      }
      if (!res.ok) {
        setState("invalid");
        return;
      }

      const data = (await res.json()) as { valid: boolean; prescription: Prescription | null };
      if (data.valid && data.prescription) {
        setRx(data.prescription);
        setState("valid");
      } else {
        setState("invalid");
      }
    } catch {
      setState("invalid");
    }
  }, []);

  useEffect(() => {
    void load(rxId);
  }, [rxId, load]);

  // Poll so a lock made on the doctor's screen appears here too.
  useEffect(() => {
    if (state !== "valid") return;
    const timer = setInterval(() => void load(rxId), 1500);
    return () => clearInterval(timer);
  }, [state, rxId, load]);

  /** Confirms and locks the dispensing. */
  const lock = useCallback(async () => {
    if (!rx || rx.status === "DISPENSED") return;
    setLocking(true);
    try {
      const res = await fetch(`/api/verify/${rx.rx_id}`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        prescription?: Prescription;
      };
      if (data.prescription) setRx(data.prescription);
    } catch {
      /* the poll will retry */
    } finally {
      setLocking(false);
    }
  }, [rx]);

  /* ----------------------------- Render ----------------------------- */

  if (state === "loading") {
    return (
      <Shell>
        <p className="text-center text-sm text-slate-500">Verifying prescription…</p>
      </Shell>
    );
  }

  if (state === "invalid" || state === "missing") {
    return (
      <Shell>
        <div className="rounded-2xl border border-red-300 bg-red-50 p-6 text-center">
          <p className="text-2xl font-bold text-red-700">Invalid Rx</p>
          <p className="mt-2 text-sm text-red-600">
            This prescription link is not valid. Please ask the patient for a fresh QR code.
          </p>
        </div>
      </Shell>
    );
  }

  const rxFinal = rx!;
  const dispensed = rxFinal.status === "DISPENSED";

  return (
    <Shell>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-bold text-clinical-800">
              Verified Rx — Dr. A. Sharma (NMC #MH-48291)
            </p>
            <p className="mt-0.5 text-xs text-slate-500">
              {rxFinal.rx_id} ·{" "}
              {new Date(rxFinal.created_at).toLocaleString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${
              dispensed ? "bg-red-600 text-white" : "bg-green-600 text-white"
            }`}
          >
            {dispensed ? "DISPENSED" : "ACTIVE"}
          </span>
        </div>

        {/* Patient */}
        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Patient</p>
            <p className="font-semibold text-slate-900">{rxFinal.patient_name}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Age</p>
            <p className="font-semibold text-slate-900">{rxFinal.age || "—"} yrs</p>
          </div>
          <div className="col-span-2">
            <p className="text-[11px] uppercase tracking-wide text-slate-500">Diagnosis</p>
            <p className="font-semibold text-slate-900">{rxFinal.diagnosis || "—"}</p>
          </div>
        </div>

        {/* Medicines */}
        <div className="mt-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Medicines ({rxFinal.medicines.length})
          </p>
          <ul className="divide-y divide-slate-100">
            {rxFinal.medicines.map((med, i) => (
              <li key={i} className="py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{med.brand_name}</p>
                  {med.schedule_class === "Schedule X" && (
                    <span className="shrink-0 rounded bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                      Schedule X
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  {med.generic_name} {med.strength}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <span className="rounded bg-clinical-100 px-2 py-0.5 font-mono text-[11px] font-bold text-clinical-800">
                    {gridLabel(med.timing_grid)}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                    {med.food_rule}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                    {med.duration_days} days
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Lock */}
        <button
          type="button"
          onClick={() => void lock()}
          disabled={dispensed || locking}
          className={`touch-target mt-5 w-full rounded-xl px-4 py-3.5 text-sm font-bold text-white ${
            dispensed ? "cursor-not-allowed bg-slate-400" : "bg-green-600 hover:bg-green-700"
          }`}
        >
          {dispensed ? "Dispensing Locked" : locking ? "Locking…" : "Confirm and Lock Dispensing"}
        </button>

        {dispensed && rxFinal.dispensed_at && (
          <p className="mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-center text-xs text-red-700">
            Dispensed at {new Date(rxFinal.dispensed_at).toLocaleString("en-IN")}
          </p>
        )}

        <p className="mt-4 text-center text-[11px] text-slate-400">
          Signature {rxFinal.signature.slice(0, 16)}… · verified by VaniRx
        </p>
      </div>
    </Shell>
  );
}

/** Shared page shell for the standalone verify route. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-slate-50 px-4 py-6">
      <div className="mx-auto max-w-md">
        <p className="mb-4 text-center text-sm font-bold text-clinical-800">VaniRx · Pharmacy</p>
        {children}
      </div>
    </div>
  );
}
