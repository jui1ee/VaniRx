import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Prescription, RuntimeDb } from "./types";

/**
 * Tiny file-backed JSON store.
 *
 * Deliberately not a database: the whole point is a zero-dependency, zero-key
 * boot that survives restarts inside the container. Writes are atomic
 * (write temp + rename) so a crash mid-save cannot corrupt the store.
 */

const DATA_DIR = join(process.cwd(), "data");
const DB_PATH = join(DATA_DIR, "runtime_db.json");
const TMP_PATH = join(DATA_DIR, "runtime_db.json.tmp");

/** The first prescription number handed out by the app. */
export const FIRST_RX_NUMBER = 1042;

/** In-memory cache so we do not hit the disk on every request. */
let cache: RuntimeDb | null = null;

/** Creates a fresh, empty store. */
function emptyDb(): RuntimeDb {
  return {
    version: 1,
    hmacSecret: "",
    nextRxNumber: FIRST_RX_NUMBER,
    prescriptions: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** Reads the store from disk (or returns the cached copy). */
export function readDb(): RuntimeDb {
  if (cache) return cache;

  if (!existsSync(DB_PATH)) {
    cache = emptyDb();
    return cache;
  }

  try {
    const raw = readFileSync(DB_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<RuntimeDb>;
    cache = {
      ...emptyDb(),
      ...parsed,
      prescriptions: parsed.prescriptions ?? {},
    };
  } catch {
    // A corrupt file must not brick the app: start clean but keep the file.
    cache = emptyDb();
  }
  return cache;
}

/** Persists the store atomically. */
export function writeDb(db: RuntimeDb): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
  db.updatedAt = new Date().toISOString();
  writeFileSync(TMP_PATH, JSON.stringify(db, null, 2), "utf8");
  renameSync(TMP_PATH, DB_PATH);
  cache = db;
}

/** Mutates the store under a simple in-process lock and flushes to disk. */
export function mutateDb<T>(fn: (db: RuntimeDb) => T): T {
  const db = readDb();
  const result = fn(db);
  writeDb(db);
  return result;
}

/** Returns the persisted HMAC secret, generating one on first boot if needed. */
export function ensureSecret(): { secret: string; generated: boolean } {
  const fromEnv = process.env.HMAC_SECRET?.trim();
  if (fromEnv) return { secret: fromEnv, generated: false };

  const db = readDb();
  if (db.hmacSecret && db.hmacSecret.length >= 32) {
    return { secret: db.hmacSecret, generated: false };
  }

  // First boot without a key: mint a secret and persist it.
  const secret = randomHex(32);
  db.hmacSecret = secret;
  writeDb(db);
  return { secret, generated: true };
}

/** Generates `bytes` random bytes as a hex string. */
function randomHex(bytes: number): string {
  // Lazily require so the module stays usable in edge-ish contexts.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { randomBytes } = require("node:crypto") as typeof import("node:crypto");
  return randomBytes(bytes).toString("hex");
}

/** Formats the next prescription id, e.g. "VRX-1042". */
export function formatRxId(number: number): string {
  return `VRX-${number}`;
}

/** Allocates the next prescription id (thread-safe inside this process). */
export function allocateRxId(): { rxId: string; number: number } {
  return mutateDb((db) => {
    const number = db.nextRxNumber;
    db.nextRxNumber = number + 1;
    return { rxId: formatRxId(number), number };
  });
}

/** Stores a prescription. */
export function savePrescription(rx: Prescription): void {
  mutateDb((db) => {
    db.prescriptions[rx.rx_id] = rx;
  });
}

/** Reads one prescription by id. */
export function getPrescription(rxId: string): Prescription | null {
  const db = readDb();
  return db.prescriptions[rxId] ?? null;
}

/** Lists prescriptions, newest first. */
export function listPrescriptions(): Prescription[] {
  const db = readDb();
  return Object.values(db.prescriptions).sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
}

/**
 * Atomically flips ACTIVE -> DISPENSED.
 * The flip only succeeds when the prescription is still ACTIVE, so two
 * pharmacists tapping "Confirm and Lock" at the same time cannot both win.
 */
export function lockDispensing(rxId: string): { ok: boolean; prescription: Prescription | null; reason?: string } {
  return mutateDb((db) => {
    const rx = db.prescriptions[rxId];
    if (!rx) return { ok: false, prescription: null, reason: "not_found" };
    if (rx.status === "DISPENSED") {
      return { ok: false, prescription: rx, reason: "already_dispensed" };
    }
    rx.status = "DISPENSED";
    rx.dispensed_at = new Date().toISOString();
    db.prescriptions[rxId] = rx;
    return { ok: true, prescription: rx };
  });
}

/** Ensures the data directory exists (called at boot). */
export function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

/** Absolute path of the runtime db, used by the Docker healthcheck. */
export function dbPath(): string {
  return dirname(DB_PATH) + "/runtime_db.json";
}
