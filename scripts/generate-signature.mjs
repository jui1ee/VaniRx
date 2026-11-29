/**
 * Generates `public/signature.png` — a clean, transparent-background PNG of a
 * doctor's signature graphic.
 *
 *   node scripts/generate-signature.mjs
 *
 * The file is committed to the repo so `pdf-lib` never hits ENOENT at runtime
 * and the Docker build needs no image tooling. This script exists so the asset
 * can be regenerated deterministically.
 *
 * The PNG is written by hand (no image libraries): a 480x160 RGBA canvas with
 * a smooth cursive stroke path is rasterised and encoded with zlib.
 */

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const WIDTH = 480;
const HEIGHT = 160;
const OUTPUT = resolve(process.cwd(), "public", "signature.png");

/** CRC-32 table for PNG chunk checksums. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

/** Computes a PNG chunk CRC. */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Builds a PNG chunk from a type + payload. */
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * The signature strokes, as normalised control points.
 * Each path is interpolated with a Catmull-Rom spline to give the stroke a
 * natural, handwritten flow.
 *
 * The letterforms are a flowing cursive "A. Sharma" with a crossbar flourish
 * and a long underline — the shape a doctor actually signs with.
 */
const PATHS = [
  // Capital "A": up-stroke, down-stroke, then the crossbar.
  [
    [36, 116], [44, 82], [56, 48], [66, 40], [76, 62], [88, 108], [94, 122],
    [78, 120], [104, 108], [126, 98],
  ],
  // ". S" — the dot, then the capital S flowing into the h.
  [
    [104, 116], [118, 104], [132, 88], [146, 70], [156, 66], [160, 82],
    [152, 100], [146, 112], [154, 116], [166, 104],
  ],
  // "harma" — connected lowercase flow.
  [
    [166, 104], [178, 118], [186, 96], [192, 70], [198, 106], [212, 102],
    [222, 76], [230, 108], [246, 96], [256, 72], [262, 104], [278, 94],
  ],
  // The long underline flourish beneath the name.
  [
    [30, 134], [110, 142], [200, 139], [300, 132], [398, 139], [452, 128],
  ],
  // The cross-stroke flourish over the surname.
  [
    [300, 56], [330, 46], [364, 58], [400, 48], [430, 60],
  ],
];

/** Catmull-Rom interpolation between control points. */
function catmullRom(points, samplesPerSegment = 24) {
  const out = [];
  const pts = points;
  if (pts.length < 2) return pts;

  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? pts[i + 1];

    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;

      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);

      out.push([x, y]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/**
 * Renders the strokes into an RGBA buffer with anti-aliased round caps.
 * `buffer` stores coverage (0..1) in the alpha channel; the ink colour is
 * applied at encode time so the PNG stays fully transparent outside the ink.
 */
function renderStrokes() {
  const coverage = new Float32Array(WIDTH * HEIGHT);
  const radius = 2.6;

  for (const path of PATHS) {
    const points = catmullRom(path);

    for (let i = 0; i < points.length - 1; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[i + 1];

      // Densely sample the segment so the stroke is continuous.
      const dist = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(2, Math.ceil(dist * 2));

      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;

        // Stamp a soft round dab.
        const minX = Math.max(0, Math.floor(px - radius - 1));
        const maxX = Math.min(WIDTH - 1, Math.ceil(px + radius + 1));
        const minY = Math.max(0, Math.floor(py - radius - 1));
        const maxY = Math.min(HEIGHT - 1, Math.ceil(py + radius + 1));

        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
            // Smooth falloff over one pixel at the edge.
            const a = Math.max(0, Math.min(1, radius - d + 0.5));
            if (a <= 0) continue;
            const idx = y * WIDTH + x;
            if (a > coverage[idx]) coverage[idx] = a;
          }
        }
      }
    }
  }

  return coverage;
}

/** Encodes the coverage buffer as an RGBA PNG. */
function encodePng(coverage) {
  // Raw scanlines: filter byte 0 + RGBA per pixel.
  const raw = Buffer.alloc(HEIGHT * (1 + WIDTH * 4));

  for (let y = 0; y < HEIGHT; y++) {
    const base = y * (1 + WIDTH * 4);
    raw[base] = 0; // filter: none

    for (let x = 0; x < WIDTH; x++) {
      const alpha = Math.round(Math.min(1, coverage[y * WIDTH + x]) * 255);
      const off = base + 1 + x * 4;
      // Ink colour: deep near-black teal, with the alpha carrying the coverage.
      raw[off] = 0x0d; // R
      raw[off + 1] = 0x1f; // G
      raw[off + 2] = 0x1e; // B
      raw[off + 3] = alpha; // A
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(WIDTH, 0);
  ihdr.writeUInt32BE(HEIGHT, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Entry point. */
const coverage = renderStrokes();
const png = encodePng(coverage);
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, png);

// Sanity check: count non-transparent pixels.
let ink = 0;
for (const v of coverage) if (v > 0.05) ink++;
console.log(`[signature] wrote ${OUTPUT} (${png.length} bytes, ${WIDTH}x${HEIGHT}, ${ink} ink pixels)`);
