import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * HMAC-SHA256 signing for prescriptions.
 *
 * The secret comes from `HMAC_SECRET` when provided. When it is missing we
 * generate a 32-byte hex secret once and persist it in the runtime store, so
 * a zero-key boot still produces verifiable, tamper-evident prescriptions.
 */

/** Signs a canonical payload with the active secret. */
export function signPayload(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

/**
 * The canonical string that gets signed.
 * Field order is fixed so the same prescription always yields the same signature.
 */
export function canonicalPayload(fields: {
  rx_id: string;
  patient_name: string;
  age: string;
  phone: string;
  diagnosis: string;
  medicines: { brand_name: string; generic_name: string; strength: string; timing_grid: number[]; duration_days: number }[];
  created_at: string;
}): string {
  const meds = fields.medicines
    .map(
      (m) =>
        `${m.brand_name}|${m.generic_name}|${m.strength}|${m.timing_grid.join("-")}|${m.duration_days}`,
    )
    .join(";");
  return [
    fields.rx_id,
    fields.patient_name,
    fields.age,
    fields.phone,
    fields.diagnosis,
    meds,
    fields.created_at,
  ].join("~");
}

/**
 * Constant-time signature comparison.
 * Returns false for any length mismatch instead of throwing.
 */
export function safeCompare(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Generates a fresh 32-byte hex secret. */
export function generateSecret(): string {
  return randomBytes(32).toString("hex");
}

/**
 * The URL-safe signature parameter used in QR codes and verify links.
 * Keeps the signature readable when a pharmacist scans it off a phone screen.
 */
export function signForLink(payload: string, secret: string): string {
  return signPayload(payload, secret).slice(0, 32);
}
