# VaniRx

**Voice to prescription for Indian doctors.** A doctor dictates in English/Hinglish, Hindi, or Marathi; VaniRx extracts multiple medicines and their separate instructions, grounds drug names against an Indian medicine dataset, and prepares an editable prescription with a patient message and QR-coded PDF.

> **Prototype.** Not a medical device. Not a substitute for clinical judgement.

---

## Table of contents

- [What it does](#what-it-does)
- [Quick start (Docker)](#quick-start-docker)
- [Local development](#local-development)
- [Environment variables](#environment-variables)
- [The four-step flow](#the-four-step-flow)
- [Architecture](#architecture)
- [Formulary dataset & attribution](#formulary-dataset--attribution)
- [Regulatory notes](#regulatory-notes)
- [API reference](#api-reference)
- [Troubleshooting](#troubleshooting)

---

## What it does

| Step | What happens |
| --- | --- |
| **1. Capture** | Hold the mic to dictate. Releasing it leaves the transcript on screen for review; it does not parse or change steps. Edit the text, then select **Parse transcript**. |
| **2. Extract & confirm medicines** | Extracts multiple medicine names and keeps each medicine's timing separate. English, Hindi, and Marathi time phrases map to Morning-Afternoon-Night. Unclear names show **Did you mean?** suggestions here. |
| **3. Confirm prescription** | Review and edit medicine, dose times, food instructions, and duration. Unverified medicines must be resolved before approval. Schedule X entries show a warning and print-slip option. |
| **4. Send & verify** | Approved prescriptions receive an HMAC-SHA256 signature, patient message, clinic PDF with QR code, and an atomic pharmacist lock that changes `ACTIVE → DISPENSED`. |

### Zero-key by design

The app **boots and completes the entire flow with no `.env` file and no API keys**. Every keyed integration sits behind a capability probe (`GET /api/capabilities`). When a key is missing, the UI shows a subtle notice and runs the keyless path:

| Integration | With key | Without key (default) |
| --- | --- | --- |
| Wispr Flow | 16 kHz PCM streamed to the Wispr WebSocket | Browser Web Speech API using the selected English, Hindi, or Marathi locale |
| Anthropic | Claude fast path for structured extraction | Deterministic TypeScript parser |
| WhatsApp | Meta WhatsApp Cloud API | In-app simulator + `wa.me` deep link |
| HMAC secret | `HMAC_SECRET` from the environment | 32-byte secret generated once at first boot and persisted in `data/runtime_db.json` |

---

## Quick start (Docker)

```bash
git clone https://github.com/jui1ee/VaniRx.git
cd VaniRx
docker compose up --build
```

Open **<http://localhost:3000>**. No `.env` needed — the app boots with the local fallbacks and every feature is usable.

The Docker image is multi-stage (`node:22-alpine`) and ships only the Next.js standalone output:

- `.next/standalone` → `/app`
- `.next/static` → `/app/.next/static`
- `public` → `/app/public` (includes the committed `signature.png`)
- `data` → `/app/data`, owned by `nextjs:nodejs` so `data/runtime_db.json` is writable at runtime
- Runs as the unprivileged `nextjs` user (uid 1001), with a health check against `/api/capabilities`

Prescriptions live in a named volume (`vanirx_data`) so they survive `docker compose down`.

```bash
docker compose logs -f vanirx      # follow the boot log
docker compose down -v              # stop and wipe the prescription store
```

---

## Local development

Requires **Node.js 22+**.

```bash
npm install          # installs deps and writes package-lock.json
npm run dev          # http://localhost:3000
```

Other scripts:

```bash
npm run build        # production build (standalone output)
npm start            # serve the production build
npm test             # parser regression tests
npm run typecheck    # tsc --noEmit
npm run formulary:build   # regenerate data/indian_formulary.json from the CSV
npm run signature:build   # regenerate public/signature.png
```

`npm test` runs focused parser regressions for English, Hindi, and Marathi timing, multiple medicines with separate times, and Devanagari medicine names.

### Regenerating the formulary

`data/indian_formulary.json` is **committed**, so a fresh clone needs no network access. To rebuild it from the source dataset:

```bash
npm run formulary:build
# -> downloads the CSV into data/source/, parses 253,973 rows,
#    writes data/indian_formulary.json (801 brands)
```

If the download is blocked, the script falls back to a curated list of 130 real Indian brands (`scripts/fallback-formulary.ts`) in the identical schema.

### Testing the flow without a microphone

The Doctor Workspace ships with four one-click presets that exercise the whole pipeline:

1. **Self-correction** — `"Dolo 500… actually Dolo 650"` → only `Dolo 650` survives
2. **Ambiguous drug** — `"Azithal 250"` → amber *Verify Drug* state, approval blocked
3. **Schedule X** — `"Zolpidem-X 10"` → red banner + 58 mm thermal print view
4. **Voice snippet** — `"Viral Fever Protocol"` → expands into 3 verified medicines

---

## Environment variables

**Every variable is optional.** Copy `.env.example` to `.env` only if you want to enable a keyed integration.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `WISPR_API_KEY` | No | _unset_ | Wispr Flow streaming STT. The key stays on the server; the browser receives a short-lived client token from `/api/wispr-token`. Without it the browser Web Speech API is used. |
| `ANTHROPIC_API_KEY` | No | _unset_ | Claude fast path for structured extraction. Output is always re-validated and re-grounded against the offline formulary in code; any problem falls back to the deterministic parser. |
| `WHATSAPP_TOKEN` | No | _unset_ | Meta WhatsApp Cloud API bearer token. |
| `WHATSAPP_PHONE_ID` | No | _unset_ | Meta WhatsApp Cloud API phone number id. Both are required for real delivery. |
| `HMAC_SECRET` | No | _generated_ | Secret used to sign prescriptions. When unset, a 32-byte hex secret is generated once at first boot and persisted in `data/runtime_db.json`. |

---

## The four-step flow

### Step 1 — Setup, capture, and transcript review

Patient name, age, preferred language (`Hindi`, `Marathi`, `Tamil`, `Bengali`, `English`) and a 10-digit WhatsApp number, plus one large **Hold to Dictate Rx** button driven by pointer events (`onPointerDown` / `onPointerUp` / `onPointerLeave`).

While held, a live `<canvas>` waveform and the streaming transcript are shown. Releasing the button only completes dictation: the doctor stays on this step and can review or edit the transcript. Select **Parse transcript** when ready to continue. The transcript box is editable and auto-expands when speech recognition is unsupported or the microphone is denied.

The dictation language is selected separately from the patient's message language: English/Hinglish, Hindi, or Marathi.

An info hint explains how to dictate multiple medicines with connectors such as English **and**, Hindi **aur**, or Marathi **aani**.

### Step 2 — Extract and confirm medicines

Selecting **Parse transcript** sanitises the transcript and extracts all detected medicines. If the capture was shorter than 1500 ms or produced no text, the app stops with exactly:

> Audio unclear — hold mic closer and repeat medicine names.

Each medicine keeps its own timing and instructions. The parser supports multiple medicine names in a transcript and recognizes English, Hindi, and Marathi timing phrases.

#### Structured extraction and formulary grounding

**Timing** → Morning-Afternoon-Night grid:

| Slot | English | Hindi | Marathi | Grid |
| --- | --- | --- | --- | --- |
| Morning | `morning` | `subah` / सुबह | `sakali` / सकाळी | `1-0-0` |
| Afternoon | `afternoon`, `noon` | `dopahar` / दोपहर | `dupari` / दुपारी | `0-1-0` |
| Night | `night`, `evening` | `raat`, `shaam` / रात, शाम | `ratri`, `sandhyakali` / रात्री, संध्याकाळी | `0-0-1` |
| Morning + night | `morning and night` | `subah-shaam` / सुबह-शाम | `sakali ani ratri` / सकाळी आणि रात्री | `1-0-1` |
| All three | `morning, afternoon and night` | `subah, dopahar aur raat` | `sakali, dupari ani ratri` | `1-1-1` |

**Food rule** → `khali pet` / `before food` / `jevnaadhi` → **Before Food**; `khane ke baad` / `after food` / `jevnanantar` → **After Food**.

Distinct medicine names are extracted across comma-separated lists and common English, Hindi, and Marathi conjunctions. Each medicine's timing is resolved from its own clause.

**Duration** → number words across Hindi (`ek`, `do`, `teen`, `chaar`, `paanch`, `saat`), Marathi (`don`, `paach`) and supported Tamil terms (`onnu`, `oru`, `rendu`, `moonu`, `anju`, `ezhu`), plus digits before `din` / `divas` / `naal` / `days`.

**Grounding** → the brand name is normalised (form words stripped, lowercased) and compared against `data/indian_formulary.json` using combined trigram Jaccard + Levenshtein similarity:

- score `>= 0.85` → verified; brand, generic, strength and schedule class are attached from the dataset row
- score `< 0.85` → `needs_verification: true`; the closest matches are offered as one-tap **Did you mean?** choices in this step

Every card shows the drug as `Dolo 650 (Paracetamol 650 mg)`.

### Step 3 — Confirm prescription

Review the editable medicine cards, diagnosis, tap-to-toggle `M-A-N` grid labelled `1-0-1`, `Before Food` / `After Food` badge, and duration in days. Brand, generic, strength, and schedule class can be edited. Info hints explain the editable fields.

- **Amber rows** carry a `Verify Drug` badge. Unverified medicines must be confirmed before **Approve and Send**; the API also rejects unverified medicines with `409`.
- **Schedule X rows** show a red banner — *"Schedule X Drug — Print slip and add physical wet signature"* — with a one-tap `58mm` thermal print view (`@media print` CSS + `window.print()`).

### Step 4 — Dual delivery and pharmacy lock

Approving stores the prescription with an incrementing id starting at `VRX-1042`, an HMAC-SHA256 signature and status `ACTIVE`, then shows a green banner:

> Rx #VRX-1042 sent to Ramesh Ji on WhatsApp

1. **Patient WhatsApp tab** — a chat bubble with a jargon-free message built strictly from the fixed per-language templates in `lib/templates.ts` (never LLM-generated), an inline **Listen to Instructions** button using `window.speechSynthesis` with the patient's locale (`hi-IN`, `mr-IN`, `ta-IN`, `bn-IN`, `en-IN`), and a downloadable clinic letterhead PDF. Ticks animate Sent → Delivered (1 s) → Read (2.5 s).
2. **Open in WhatsApp** — a `https://wa.me/91{phone}?text=…` deep link carrying the message and the verification URL.
3. **Optional** — with `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_ID` set, the message is sent through the Meta WhatsApp Cloud API (`graph.facebook.com/v26.0/{phone_id}/messages`); otherwise the response reports `deliveryMode: "simulator_and_deep_link"`.

**PDF** (`pdf-lib`, `GET /api/pdf/[rxId]`) — an A4 letterhead with the clinic header, `Dr. A. Sharma, NMC #MH-48291`, patient details, the medicine table, `public/signature.png`, and a QR code encoding `{requestOrigin}/verify/{rxId}?sig={hmac}`. The origin is derived from the request headers (`x-forwarded-host` / `host`), so a QR printed in one clinic resolves correctly on any host that served it.

**Verify route** (`/verify/[rxId]`) — the `sig` parameter is compared with `crypto.timingSafeEqual`; an invalid signature renders **"Invalid Rx"**. A valid one shows *"Verified Rx — Dr. A. Sharma (NMC #MH-48291)"*, the timestamp, the medicine list, a green `ACTIVE` badge and **Confirm and Lock Dispensing**. Tapping it flips `ACTIVE → DISPENSED` atomically, records `dispensedAt`, turns the badge red and disables the button. The lock persists across reloads and is visible in every pane.

---

## Architecture

```
app/
  page.tsx                      Doctor Workspace + right-hand tabs
  verify/[rxId]/page.tsx        Standalone pharmacist route (force-dynamic)
  verify/[rxId]/VerifyClient.tsx
  api/capabilities/route.ts     Which integrations are live
  api/parse-rx/route.ts         Sanitise -> structure -> ground
  api/prescriptions/route.ts    Create, sign, deliver
  api/verify/[rxId]/route.ts    Read (GET) / lock (POST)
  api/pdf/[rxId]/route.ts       A4 letterhead + QR
  api/wispr-token/route.ts      Short-lived Wispr client token
components/
  DoctorWorkspace.tsx           Four-stage doctor workflow
  WhatsAppSimulator.tsx         Patient message, TTS, deep link
  PharmacistVerify.tsx          Live pharmacist view
hooks/
  useVoiceDictation.ts          Hold-to-dictate: Wispr + Web Speech
lib/
  types.ts        Domain types
  formulary.ts    Pure matching primitives (client-safe)
  formulary.data.ts  Filesystem loader (server-only)
  parser.ts       Sanitiser, timing/food/duration, grounding
  templates.ts    Fixed per-language patient templates
  pdf.ts          pdf-lib letterhead + QR
  crypto.ts       HMAC signing + timing-safe compare
  store.ts        Atomic JSON store
data/
  indian_formulary.json         801 brands (committed)
  source/                       Raw dataset CSV
scripts/
  build-formulary.ts            CSV -> formulary JSON
  fallback-formulary.ts         Curated fallback list
  generate-signature.mjs        public/signature.png
public/
  signature.png                 Transparent PNG signature (committed)
```

`lib/formulary.ts` holds only pure matching logic so it can be bundled into client components; the filesystem loader lives in `lib/formulary.data.ts`. Both the build script and the runtime import the same helpers, so the committed JSON and the runtime matcher cannot drift apart.

The runtime store is a small JSON file written atomically (temp file + rename). It is deliberately not a database: the point is a zero-dependency, zero-key boot that survives container restarts.

---

## Formulary dataset & attribution

The offline formulary is built from the **"A-Z Medicine Dataset of India"**.

| | |
| --- | --- |
| **Dataset** | A-Z Medicine Dataset of India |
| **Author** | Shudhanshu Singh |
| **Published on** | Kaggle — <https://www.kaggle.com/datasets/shudhanshusingh/indian-medicine-dataset> |
| **Mirror used** | <https://github.com/BahaaMohammedElkady/A_Z_medicines_dataset_of_India> → `Datasets/A_Z_medicines_dataset_of_India.csv` |
| **Mirror size** | 31,807,827 bytes — byte-identical to the Kaggle release |
| **Rows** | 253,973 medicines |
| **Columns used** | `name`, `short_composition1`, `short_composition2`, `manufacturer_name`, `price(₹)`, `Is_discontinued` |
| **Licence** | **CC BY-SA 4.0** |
| **Built output** | `data/indian_formulary.json` — 801 brands, ~205 KB |

**How the build works** (`scripts/build-formulary.ts`):

1. Brand names are normalised for matching by stripping form words (`Tablet`, `Capsule`, `Syrup`, `Injection`, `Tab`, `Cap`) and dose-form suffixes (`Duo`, `DT`, `PR`, `ER`, `SR`, `XR`, `CD`), then lowercased — while a clean display name is preserved (`"Dolo 650 Tablet"` → `Dolo 650`).
2. Composition is split into `generic_name` and `strength`. Where the dataset lists salts in an unreliable order (the `Pan-D` row lists Domperidone before Pantoprazole), the salt whose name best overlaps the brand wins; where salts sum to the branded strength (`Augmentin 625` = Amoxycillin 500 + Clavulanic Acid 125) the sum is reported.
3. The 500–800 most commonly prescribed brands are kept, ranked by a heuristic over the dataset's own signals (brand recognition, pack price, formulation, discontinuation flag). `Dolo 500`, `Dolo 650`, `Pan-D`, `Azithral 250`, `Azithral 500`, `Augmentin 625` and `Cetirizine 10` are always included regardless of rank.
4. `schedule_class` is mapped per the Drugs and Cosmetics Rules, 1945 (`OTC`, `H`, `H1`, `X`), and one clearly flagged `"mock": true` Schedule X entry (`Zolpidem-X 10`) is appended so the Schedule X path can be demonstrated without shipping a real psychotropic listing.

**Attribution is required by CC BY-SA 4.0.** If you redistribute the formulary or a derivative, keep this section and the licence.

---

## Regulatory notes

- The app is a **prototype**, not a certified medical device, and does not replace clinical judgement.
- `schedule_class` values are an **approximation** inferred from brand and salt names plus a keyword heuristic, not an authoritative regulatory classification. Do not rely on them for dispensing decisions.
- The single Schedule X entry (`Zolpidem-X 10`) is a **synthetic placeholder** marked `"mock": true`. It exists so the red-alert and 58 mm print path can be demonstrated. It is not a real product listing.
- The doctor is the final authority. Every prescription requires explicit confirmation before it is signed.

---

## API reference

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/capabilities` | Which integrations are live. Never blocks the app. |
| `POST` | `/api/parse-rx` | Sanitise + structure + ground a transcript. |
| `GET` | `/api/prescriptions` | List stored prescriptions. |
| `POST` | `/api/prescriptions` | Create, sign and deliver a prescription. |
| `GET` | `/api/verify/[rxId]?sig=…` | Read a prescription. `401` on a bad signature. |
| `POST` | `/api/verify/[rxId]` | Atomically lock `ACTIVE → DISPENSED`. |
| `GET` | `/api/pdf/[rxId]` | A4 letterhead PDF with QR code. |
| `POST` | `/api/wispr-token` | Short-lived Wispr client token + dictionary. |

All API routes and `/verify/[rxId]` export `export const dynamic = "force-dynamic"`, so Next.js 15 production builds never serve a cached prescription state.

---

## Troubleshooting

**The microphone does nothing.**
The browser needs a secure context. `localhost` works; a LAN IP over plain HTTP does not. Use `https://` (a tunnel or a reverse proxy) for real devices on the clinic network.

**"Audio unclear — hold mic closer and repeat medicine names."**
The capture was under 1500 ms or produced no transcript. Hold the button longer and speak closer to the mic. You can always type into the transcript box instead.

**A drug shows the amber "Verify Drug" badge.**
The dictated name did not match the formulary above 0.85 confidence. Tap one of the replacement chips to confirm the intended product — approval is blocked until every amber row is confirmed.

**The PDF is blank or the QR does not scan.**
Check that `public/signature.png` exists and that the server can reach `data/indian_formulary.json`. The QR encodes the origin of the request that generated the PDF, so scan it from the same host that served it.

**`docker compose up` fails to bind port 3000.**
Another process is using the port. Change the left-hand side of the port mapping in `docker-compose.yml` (e.g. `"3001:3000"`) — the app still listens on 3000 inside the container.

---

## Licence

Code: MIT. Formulary data: CC BY-SA 4.0 (see [attribution](#formulary-dataset--attribution)).
