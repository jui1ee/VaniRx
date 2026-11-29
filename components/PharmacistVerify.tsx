"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { gridLabel } from "@/lib/parser";
import type { Prescription } from "@/lib/types";

/**
 * Pharmacist verification pane.
 *
 * Reads the same server-stored prescription as the standalone
 * `/verify/[rxId]` page and polls for live updates, so a lock made on another
 * tab or phone shows up here within a second.
 */

/** Props for {@link PharmacistVerify}. */
export interface PharmacistVerifyProps {
  prescription: Prescription | null;
  /** Base origin used to build the verify link. */
  origin: string;
}

/** The pharmacist pane component. */
export function PharmacistVerify({ prescription, origin }: PharmacistVerifyProps) {
  const [live, setLive] = useState<Prescription | null>(prescription);
  const [locking, setLocking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Tracks the poll timer. */
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setLive(prescription);
  }, [prescription]);

  /** Fetches the current state of the prescription from the server. */
  const refresh = useCallback(async (rxId: string, sig: string) => {
    try {
      const res = await fetch(`/api/verify/${rxId}?sig=${encodeURIComponent(sig)}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { valid: boolean; prescription: Prescription | null };
      if (data.valid && data.prescription) setLive(data.prescription);
    } catch {
      /* transient network error — the next poll retries */
    }
  }, []);

  // Poll the server while a prescription is on screen.
  useEffect(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (!prescription) return;

    pollRef.current = setInterval(() => {
      void refresh(prescription.rx_id, prescription.signature);
    }, 1000);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [prescription, refresh]);

  /** Confirms and locks the dispensing. */
  const lock = useCallback(async () => {
    if (!live || live.status === "DISPENSED") return;
    setLocking(true);
    setError(null);

    try {
      const res = await fetch(`/api/verify/${live.rx_id}`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        prescription?: Prescription;
        reason?: string;
      };

      if (!res.ok || !data.ok) {
        setError(
          data.reason === "already_dispensed"
            ? "Already dispensed by another pharmacist."
            : "Could not lock the prescription.",
        );
        if (data.prescription) setLive(data.prescription);
        return;
      }

      if (data.prescription) setLive(data.prescription);
    } catch {
      setError("Network error while locking.");
    } finally {
      setLocking(false);
    }
  }, [live]);

  if (!prescription) {
    return (
      <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
        No prescription to verify yet. Approve one on the left, or open a verify link on a phone.
      </div>
    );
  }

  const dispensed = live?.status === "DISPENSED";
  const verifyUrl = `${origin.replace(/\/$/, "")}/verify/${live!.rx_id}?sig=${live!.signature}`;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-card">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-clinical-700">
            Pharmacist Verify · {live!.rx_id}
          </p>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
              dispensed ? "bg-red-600 text-white" : "bg-green-600 text-white"
            }`}
          >
            {dispensed ? "DISPENSED" : "ACTIVE"}
          </span>
        </div>
        <p className="text-xs text-slate-500">
          {live!.patient_name} · {live!.age || "—"} yrs · {live!.diagnosis || "No diagnosis"}
        </p>
      </div>

      {/* Medicine list */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-card">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Medicines ({live!.medicines.length})
        </p>
        <ul className="divide-y divide-slate-100">
          {live!.medicines.map((med, i) => (
            <li key={i} className="py-2">
              <p className="text-sm font-semibold text-slate-900">{med.brand_name}</p>
              <p className="text-xs text-slate-500">
                {med.generic_name} {med.strength}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                  {gridLabel(med.timing_grid)}
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                  {med.food_rule}
                </span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                  {med.duration_days} days
                </span>
                {med.schedule_class === "Schedule X" && (
                  <span className="rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
                    Schedule X
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>

      {error && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => void lock()}
        disabled={dispensed || locking}
        className={`touch-target w-full rounded-xl px-4 py-3 text-sm font-bold text-white ${
          dispensed
            ? "cursor-not-allowed bg-slate-400"
            : "bg-green-600 hover:bg-green-700 disabled:opacity-60"
        }`}
      >
        {dispensed ? "Dispensing Locked" : locking ? "Locking…" : "Confirm and Lock Dispensing"}
      </button>

      {dispensed && live?.dispensed_at && (
        <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          Dispensed at {new Date(live.dispensed_at).toLocaleString("en-IN")}
        </p>
      )}

      <a
        href={verifyUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-center text-xs text-clinical-700 underline"
      >
        Open the standalone verify page (works on any phone)
      </a>
    </div>
  );
}
