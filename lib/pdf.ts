import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";

import { CLINIC } from "./templates";
import { gridLabel } from "./parser";
import type { Prescription } from "./types";

/**
 * Server-side prescription PDF (pdf-lib) with a letterhead, the medicine
 * table, the doctor's signature graphic and a QR code that links to the
 * verification page for this exact prescription.
 */

const TEAL = rgb(0.059, 0.463, 0.431); // #0F766E
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.39, 0.45, 0.55);
const LINE = rgb(0.85, 0.88, 0.91);

/** A4 in PDF points. */
const A4 = { width: 595.28, height: 841.89 };

/** Loads the committed signature PNG. Returns null when it is missing. */
function loadSignature(): Buffer | null {
  try {
    return readFileSync(join(process.cwd(), "public", "signature.png"));
  } catch {
    return null;
  }
}

/**
 * Builds the prescription PDF.
 *
 * @param rx           the stored prescription
 * @param requestOrigin origin the QR code must point at (derived from request
 *                     headers so a phone scanning the printout reaches the
 *                     right host)
 */
export async function buildPrescriptionPdf(
  rx: Prescription,
  requestOrigin: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4.width, A4.height]);

  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);

  const left = 48;
  let y = A4.height - 48;

  /* --------------------------- Letterhead band --------------------------- */
  page.drawRectangle({ x: 0, y: A4.height - 104, width: A4.width, height: 104, color: TEAL });

  page.drawText(CLINIC.clinicName, {
    x: left,
    y: A4.height - 50,
    size: 17,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`${CLINIC.doctorName}  |  ${CLINIC.nmc}`, {
    x: left,
    y: A4.height - 68,
    size: 10.5,
    font: regular,
    color: rgb(0.85, 0.98, 0.96),
  });
  page.drawText(`${CLINIC.address}   •   ${CLINIC.phone}`, {
    x: left,
    y: A4.height - 84,
    size: 9,
    font: regular,
    color: rgb(0.8, 0.95, 0.93),
  });

  y = A4.height - 132;

  /* ----------------------------- Rx identity ---------------------------- */
  page.drawText("PRESCRIPTION", { x: left, y, size: 13, font: bold, color: TEAL });
  y -= 20;

  const rxMeta = `Rx No: ${rx.rx_id}`;
  const dateText = new Date(rx.created_at).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  page.drawText(rxMeta, { x: left, y, size: 10, font: bold, color: INK });
  const dateWidth = regular.widthOfTextAtSize(dateText, 9.5);
  page.drawText(dateText, { x: A4.width - left - dateWidth, y, size: 9.5, font: regular, color: MUTED });
  y -= 8;
  page.drawLine({ start: { x: left, y }, end: { x: A4.width - left, y }, thickness: 1, color: LINE });
  y -= 22;

  /* ---------------------------- Patient block --------------------------- */
  const patientRows: [string, string][] = [
    ["Patient Name", rx.patient_name || "—"],
    ["Age", rx.age ? `${rx.age} yrs` : "—"],
    ["Diagnosis", rx.diagnosis || "—"],
    ["Status", rx.status === "DISPENSED" ? "DISPENSED" : "ACTIVE"],
  ];

  const colWidth = (A4.width - left * 2) / 2;
  let px = left;
  let py = y;
  patientRows.forEach((row, index) => {
    if (index % 2 === 0 && index > 0) {
      px = left;
      py -= 22;
    }
    page.drawText(row[0].toUpperCase(), { x: px, y: py, size: 7.5, font: bold, color: MUTED });
    page.drawText(row[1], { x: px, y: py - 12, size: 11, font: regular, color: INK });
    px += colWidth;
  });
  y = py - 30;

  /* ----------------------------- Medicine table ------------------------- */
  page.drawText("Rx", { x: left, y, size: 13, font: bold, color: TEAL });
  y -= 20;

  const columns = {
    no: left,
    medicine: left + 26,
    timing: left + 250,
    food: left + 320,
    days: left + 410,
  };

  page.drawRectangle({
    x: left - 6,
    y: y - 6,
    width: A4.width - left * 2 + 12,
    height: 20,
    color: rgb(0.94, 0.98, 0.97),
  });
  page.drawText("#", { x: columns.no, y, size: 8.5, font: bold, color: TEAL });
  page.drawText("MEDICINE", { x: columns.medicine, y, size: 8.5, font: bold, color: TEAL });
  page.drawText("M-A-N", { x: columns.timing, y, size: 8.5, font: bold, color: TEAL });
  page.drawText("FOOD", { x: columns.food, y, size: 8.5, font: bold, color: TEAL });
  page.drawText("DAYS", { x: columns.days, y, size: 8.5, font: bold, color: TEAL });
  y -= 20;

  rx.medicines.forEach((med, index) => {
    const nameLine = med.brand_name;
    const genericLine =
      med.generic_name && med.generic_name !== "Unknown"
        ? `${med.generic_name}${med.strength ? ` ${med.strength}` : ""}`
        : "—";

    if (y < 200) {
      // Should not happen for normal prescriptions, but keep the PDF valid.
      page.drawText("…continued on next page", { x: left, y, size: 9, font: italic, color: MUTED });
      return;
    }

    page.drawText(String(index + 1), { x: columns.no, y, size: 10, font: regular, color: INK });
    page.drawText(nameLine, { x: columns.medicine, y, size: 10.5, font: bold, color: INK });
    page.drawText(genericLine, { x: columns.medicine, y: y - 12, size: 8.5, font: regular, color: MUTED });
    page.drawText(gridLabel(med.timing_grid), { x: columns.timing, y, size: 10, font: bold, color: TEAL });
    page.drawText(med.food_rule === "Before Food" ? "Before" : "After", {
      x: columns.food,
      y,
      size: 9.5,
      font: regular,
      color: INK,
    });
    page.drawText(String(med.duration_days), { x: columns.days, y, size: 10, font: regular, color: INK });

    y -= 14;
    page.drawLine({
      start: { x: left - 6, y },
      end: { x: A4.width - left + 6, y },
      thickness: 0.5,
      color: LINE,
    });
    y -= 16;
  });

  /* ------------------------------ QR + verify --------------------------- */
  const verifyUrl = `${requestOrigin.replace(/\/$/, "")}/verify/${rx.rx_id}?sig=${rx.signature}`;
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
    margin: 1,
    width: 256,
    color: { dark: "#0F766E", light: "#FFFFFF" },
  });
  const qrBuffer = Buffer.from(qrDataUrl.split(",")[1], "base64");
  const qrImage = await doc.embedPng(qrBuffer);

  const qrSize = 96;
  const qrX = A4.width - left - qrSize;
  let qrY = Math.max(96, y - qrSize + 8);

  page.drawImage(qrImage, { x: qrX, y: qrY, width: qrSize, height: qrSize });
  page.drawRectangle({
    x: qrX - 2,
    y: qrY - 2,
    width: qrSize + 4,
    height: qrSize + 4,
    borderColor: TEAL,
    borderWidth: 1,
  });

  page.drawText("SCAN TO VERIFY", { x: qrX, y: qrY - 16, size: 8, font: bold, color: TEAL });
  page.drawText("Pharmacist: confirm & lock", { x: qrX, y: qrY - 27, size: 7, font: regular, color: MUTED });

  /* ------------------------------ Signature ----------------------------- */
  const signature = loadSignature();
  const sigY = 96;
  if (signature) {
    const sigImage = await doc.embedPng(signature);
    page.drawImage(sigImage, { x: left, y: sigY - 22, width: 118, height: 46 });
  }
  page.drawLine({
    start: { x: left, y: sigY - 22 },
    end: { x: left + 118, y: sigY - 22 },
    thickness: 0.8,
    color: INK,
  });
  page.drawText(CLINIC.doctorName, { x: left, y: sigY - 34, size: 10, font: bold, color: INK });
  page.drawText(CLINIC.nmc, { x: left, y: sigY - 45, size: 8.5, font: regular, color: MUTED });

  /* -------------------------------- Footer ------------------------------ */
  const footerText = `This prescription is digitally signed. Signature: ${rx.signature.slice(0, 24)}…  •  Generated by VaniRx`;
  page.drawText(footerText, { x: left, y: 44, size: 7.5, font: regular, color: MUTED });
  page.drawText("Not a substitute for clinical judgement. Verify before dispensing.", {
    x: left,
    y: 33,
    size: 7.5,
    font: italic,
    color: MUTED,
  });

  return doc.save();
}

/** Converts a verification URL into a QR data URL (used by the API route). */
export async function buildQrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, {
    margin: 1,
    width: 256,
    color: { dark: "#0F766E", light: "#FFFFFF" },
  });
}
