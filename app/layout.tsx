import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "VaniRx — Voice to Prescription",
  description:
    "Voice-to-prescription workspace for Indian doctors: dictate in Hinglish, get a bilingual patient WhatsApp message and a verifiable QR prescription.",
  applicationName: "VaniRx",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0F766E",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 font-sans text-slate-900 antialiased">{children}</body>
    </html>
  );
}
