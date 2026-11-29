# VaniRx — Project Status

Voice-to-prescription prototype for Indian doctors. Dictate in Hinglish/Marathi/Tamil → grounded
prescription → bilingual patient WhatsApp → QR-verified pharmacy lock.

**Stack:** Next.js 15.5.4 (App Router, TS), Tailwind, pdf-lib, qrcode. `output: "standalone"`.
**Code:** 5,662 lines across 25 source files (`app/`, `components/`, `hooks/`, `lib/`, `scripts/`).

---

## Current state

| Area | Status |
|---|---|
| Build | `npm run build` green, `tsc --noEmit` clean |
| Runtime | Boots with zero keys; standalone server verified on port 3000 |
| Formulary | 801 brands committed, built from the real Kaggle dataset |
| Presets 1–4 | All verified in a real browser |
| HTTP surface | 28/28 end-to-end checks pass |
| PDF | 19/19 structural checks pass (A4, QR + signature embedded, all fields) |
| README | 56/56 factual claims verified against live code |
| Docker | Layout simulated + booted; **not** built with a real Docker daemon |

---

## Operation flow

```
Hold mic ──► raw audio ──► STT (Wispr WebSocket | Web Speech API)
                                     │
                                     ▼
                    sanitize: self-correction → fillers
                                     │
                                     ▼
                    parse: timing / food / duration / brand
                                     │
                                     ▼
                    ground vs data/indian_formulary.json
                    (trigram Jaccard + Levenshtein, threshold 0.85)
                                     │
              ┌──────────────────────┴──────────────────────┐
        score ≥ 0.85                                 score < 0.85
              │                                            │
        "Verified" (teal)                    "Verify Drug" (amber) + chips
              │                                            │
              │                                    tap chip to confirm
              └──────────────────────┬──────────────────────┘
                                     ▼
                     Schedule X? ──yes──► red banner + 58mm print slip
                                     │ no
                                     ▼
                    [Approve and Send]  (blocked while any amber row)
                                     │
                                     ▼
             POST /api/prescriptions ──► VRX-1042+ , HMAC-SHA256 sig, ACTIVE
                     │              │              │
              green banner     WhatsApp       PDF + QR
              "Rx #VRX-1044    msg + TTS     (A4 letterhead)
               sent to ..."    + wa.me
                                     │
                                     ▼
              Pharmacist scans QR ──► /verify/[rxId]?sig=...
                                     │
                                     ▼
              sig checked (timingSafeEqual)
              invalid → "Invalid Rx"
              valid   → "Verified Rx — Dr. A. Sharma (NMC #MH-48291)"
                                     │
                       [Confirm and Lock Dispensing]
                                     │
                                     ▼
                    ACTIVE → DISPENSED (atomic, persisted)
```

---

## Features

**Capture**
- Hold-to-dictate (pointer events), live canvas waveform, streaming transcript
- Wispr Flow streaming (server-minted token, key never reaches client) + Web Speech fallback
- Editable transcript box, auto-expands when unsupported/denied
- 4 one-click presets

**Parsing**
- Self-correction resolution, filler stripping
- Timing grid M/A/N, food rule, duration across Hindi/Marathi/Tamil number words
- Protocol expansion ("Viral Fever Protocol" → 3 drugs)

**Grounding**
- 801-brand offline formulary, zero runtime network calls
- Trigram Jaccard + Levenshtein similarity, 0.85 threshold
- Top-2 replacement chips for low-confidence matches

**Clinical safety**
- Amber "Verify Drug" state blocks approval (also enforced server-side, 409)
- Schedule X red banner + 58mm thermal print view

**Delivery**
- 5 fixed patient templates (Hindi/Marathi/Tamil/Bengali/English), never LLM-generated
- TTS via `speechSynthesis` with per-language locale
- WhatsApp simulator with Sent→Delivered→Read ticks, `wa.me` deep link
- Optional Meta WhatsApp Cloud API
- A4 letterhead PDF (pdf-lib) with signature + QR

**Verification**
- HMAC-SHA256 signing, constant-time compare
- Standalone `/verify/[rxId]` route, no login
- Atomic ACTIVE→DISPENSED lock, persists across reloads and panes

**Infrastructure**
- Zero-key boot, all integrations behind `/api/capabilities`
- Auto-generated + persisted HMAC secret
- Atomic JSON store, `VRX-1042` counter
- Multi-stage Dockerfile, non-root, healthcheck, named volume
- `.env.example`, `.gitignore`, README

---

## Left to do

**Blocking / correctness**
1. Bump `next` — 15.5.4 is deprecated for CVE-2025-66478 (npm lookup was blocked; need the patched version)
2. `data/source/` CSV is 31 MB and un-ignored — decide: commit, gitignore, or trim to the 801 output rows
3. Build the Docker image for real — only the layout was simulated (no Docker daemon in WSL)

**Not yet exercised**
4. Wispr Flow path — untested against the live API (needs a real key)
5. Anthropic Claude fast path — untested against the live API (needs a real key)
6. Meta WhatsApp Cloud API delivery — untested (needs token + phone id)
7. Real microphone capture on a device — only the Web Speech fallback was exercised

**Hardening / polish**
8. No automated test suite — verification was ad-hoc scripts
9. No auth on any route; anyone with an `rxId` can read a prescription (the `sig` is the only gate)
10. No rate limiting on the API routes
11. Schedule X classification is keyword-based, not authoritative — flag before any real use
12. `data/runtime_db.json` has no migration path or schema versioning beyond `version: 1`
13. Concurrency: the store is single-process; a multi-replica deployment would need a real DB
14. Mobile layout checked via CSS breakpoint analysis, not on a physical 390px device
15. Accessibility pass (focus trap, ARIA on the grid, screen-reader labels) not done
