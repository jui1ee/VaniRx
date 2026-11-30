import { NextResponse } from "next/server";

import { canonicalPayload, signPayload } from "@/lib/crypto";
import { buildPrescriptionPdf } from "@/lib/pdf";
import { deriveOrigin } from "@/lib/origin";
import { allocateRxId, ensureSecret, savePrescription } from "@/lib/store";
import { renderPatientMessage } from "@/lib/templates";
import type {
  DeliveryMode,
  Medicine,
  PatientLanguage,
  Prescription,
} from "@/lib/types";
import { PATIENT_LANGUAGES } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Request body shape for creating a prescription. */
interface CreateRequest {
  patient_name?: string;
  age?: string;
  language?: string;
  phone?: string;
  diagnosis?: string;
  medicines?: Medicine[];
}

/** Validates + normalises the incoming medicine rows. */
function sanitiseMedicines(input: unknown): Medicine[] {
  if (!Array.isArray(input)) return [];

  const out: Medicine[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;

    const brand = typeof m.brand_name === "string" ? m.brand_name.trim() : "";
    if (!brand) continue;

    const rawGrid = m.timing_grid;
    const grid: Medicine["timing_grid"] =
      Array.isArray(rawGrid) && rawGrid.length === 3
        ? ([0, 1, 2].map((i) => (Number((rawGrid as number[])[i]) > 0 ? 1 : 0)) as Medicine["timing_grid"])
        : ([1, 0, 0] as Medicine["timing_grid"]);

    out.push({
      brand_name: brand,
      generic_name: typeof m.generic_name === "string" ? m.generic_name : "",
      strength: typeof m.strength === "string" ? m.strength : "",
      dosage: typeof m.dosage === "string" ? m.dosage : "1 tablet",
      timing_grid: grid,
      food_rule: m.food_rule === "Before Food" ? "Before Food" : "After Food",
      duration_days:
        Number.isFinite(Number(m.duration_days)) && Number(m.duration_days) > 0
          ? Math.min(90, Math.round(Number(m.duration_days)))
          : 3,
      schedule_class: (m.schedule_class as Medicine["schedule_class"]) ?? "H",
      match_score: Number.isFinite(Number(m.match_score)) ? Number(m.match_score) : 0,
      needs_verification: Boolean(m.needs_verification),
      alternatives: Array.isArray(m.alternatives) ? (m.alternatives as Medicine["alternatives"]) : [],
    });
  }
  return out;
}

/**
 * Sends the patient message through the Meta WhatsApp Cloud API.
 * Silently returns false when the integration is not configured or fails —
 * the simulator + deep link always remain available.
 */
async function sendViaWhatsAppCloudApi(
  to: string,
  message: string,
): Promise<boolean> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_ID?.trim();
  if (!token || !phoneId) return false;

  try {
    const res = await fetch(`https://graph.facebook.com/v26.0/${phoneId}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: message },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Uploads the prescription PDF to WhatsApp and sends it as a document.
 *
 * The Cloud API needs a two-step handshake for documents:
 *   1. POST the raw bytes to /media and get a media id.
 *   2. Send a message of type "document" referencing that media id.
 *
 * The PDF is built from the SAME prescription that produced the text
 * message, so the patient receives the signed A4 letterhead.
 *
 * Returns false when the integration is not configured or any step fails.
 */
async function sendPdfViaWhatsAppCloudApi(
  to: string,
  pdfBytes: Uint8Array,
  filename: string,
): Promise<boolean> {
  const token = process.env.WHATSAPP_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_ID?.trim();
  if (!token || !phoneId) return false;

  try {
    // Step 1: upload the media.
    const form = new FormData();
    form.append(
      "file",
      new Blob([pdfBytes as unknown as BlobPart], { type: "application/pdf" }),
      filename,
    );
    form.append("type", "application/pdf");
    form.append("messaging_product", "whatsapp");

    const upload = await fetch(`https://graph.facebook.com/v26.0/${phoneId}/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    if (!upload.ok) return false;

    const uploaded = (await upload.json()) as { id?: string };
    if (!uploaded.id) return false;

    // Step 2: send the document message.
    const res = await fetch(`https://graph.facebook.com/v26.0/${phoneId}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "document",
        document: {
          id: uploaded.id,
          filename,
          caption: "Your prescription (PDF) — scan the QR to verify.",
        },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Step 5: persist the approved prescription, sign it, and deliver it.
 */
export async function POST(request: Request) {
  let body: CreateRequest;
  try {
    body = (await request.json()) as CreateRequest;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const origin = deriveOrigin(request);

  const patientName = (body.patient_name ?? "").trim();
  const phone = (body.phone ?? "").replace(/\D/g, "").slice(-10);
  const medicines = sanitiseMedicines(body.medicines);

  if (!patientName) {
    return NextResponse.json({ error: "patient_name_required" }, { status: 400 });
  }
  if (!/^\d{10}$/.test(phone)) {
    return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
  }
  if (medicines.length === 0) {
    return NextResponse.json({ error: "no_medicines" }, { status: 400 });
  }
  // A prescription with unverified drugs must never be signed.
  if (medicines.some((m) => m.needs_verification)) {
    return NextResponse.json(
      { error: "unverified_medicine", detail: "Every medicine must be verified before approval." },
      { status: 409 },
    );
  }

  const language: PatientLanguage = PATIENT_LANGUAGES.includes(
    body.language as PatientLanguage,
  )
    ? (body.language as PatientLanguage)
    : "Hindi";

  const { rxId } = allocateRxId();
  const createdAt = new Date().toISOString();

  const message = renderPatientMessage({
    patient_name: patientName,
    diagnosis: body.diagnosis ?? "",
    medicines,
    language,
  });

  const { secret } = ensureSecret();
  const signature = signPayload(
    canonicalPayload({
      rx_id: rxId,
      patient_name: patientName,
      age: body.age ?? "",
      phone,
      diagnosis: body.diagnosis ?? "",
      medicines,
      created_at: createdAt,
    }),
    secret,
  );

  const rx: Prescription = {
    rx_id: rxId,
    patient_name: patientName,
    age: body.age ?? "",
    language,
    phone,
    diagnosis: body.diagnosis ?? "",
    medicines,
    signature,
    status: "ACTIVE",
    created_at: createdAt,
    dispensed_at: null,
    delivery_mode: "simulator_and_deep_link",
    message,
    message_language: language,
  };

  // Optional real WhatsApp delivery.
  const sent = await sendViaWhatsAppCloudApi(`91${phone}`, message);
  if (sent) rx.delivery_mode = "whatsapp_cloud_api";

  // Optional WhatsApp delivery of the signed PDF, right after the text.
  //
  // The PDF is built from the SAME prescription, so the patient gets the
  // letterhead the doctor signed, with the verification QR on it.
  let pdfSent = false;
  if (process.env.WHATSAPP_TOKEN?.trim() && process.env.WHATSAPP_PHONE_ID?.trim()) {
    try {
      const pdf = await buildPrescriptionPdf(rx, origin);
      pdfSent = await sendPdfViaWhatsAppCloudApi(
        `91${phone}`,
        pdf,
        `${rx.rx_id}.pdf`,
      );
      rx.pdf_sent = pdfSent;
    } catch {
      // A PDF failure must not lose the text message that already went out.
      pdfSent = false;
    }
  }

  savePrescription(rx);

  const deliveryMode: DeliveryMode = rx.delivery_mode;

  return NextResponse.json(
    {
      prescription: rx,
      rxId,
      deliveryMode,
      message,
      pdfSent,
      pdfUrl: `/api/pdf/${rx.rx_id}`,
      whatsappLink: `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`,
    },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}

/** Lists the stored prescriptions (newest first). */
export async function GET() {
  const { listPrescriptions } = await import("@/lib/store");
  return NextResponse.json(
    { prescriptions: listPrescriptions() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
