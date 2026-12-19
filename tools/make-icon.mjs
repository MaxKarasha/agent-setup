#!/usr/bin/env node
// Draws the plugin's listing icon, plugin/.claude-plugin/icon.png: a dark rounded square with three stacked bars of
// decreasing width (the tiers: start, task, enforced). 512×512 RGBA (the plugin validator asks for 512 to 2,048 px),
// 4×4 supersampled edges. node:* only. The check compares pixels, not bytes, since zlib output may differ between
// Node versions.
// Usage: node tools/make-icon.mjs [--check]   (--check exits 1 when the committed icon differs from the drawing)
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ICON = join(ROOT, 'plugin', '.claude-plugin', 'icon.png');

const SIZE = 512;
const SCALE = SIZE / 256; // the shapes below are drawn on a 256-unit grid
const SAMPLES = 4;
const BACKGROUND = [27, 31, 39]; // #1b1f27
const ACCENT = [245, 165, 36]; // #f5a524

/** Rounded rectangles as {x, y, w, h, r, color} on the 256-unit grid, painted in order. */
const GRID = [
  { x: 16, y: 16, w: 224, h: 224, r: 48, color: BACKGROUND },
  { x: 56, y: 66, w: 144, h: 28, r: 14, color: ACCENT },
  { x: 56, y: 114, w: 104, h: 28, r: 14, color: ACCENT },
  { x: 56, y: 162, w: 64, h: 28, r: 14, color: ACCENT },
];
const SHAPES = GRID.map((s) => ({ ...s, x: s.x * SCALE, y: s.y * SCALE, w: s.w * SCALE, h: s.h * SCALE, r: s.r * SCALE }));

function inside({ x, y, w, h, r }, px, py) {
  const cx = Math.max(x + r, Math.min(px, x + w - r));
  const cy = Math.max(y + r, Math.min(py, y + h - r));
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r && px >= x && px <= x + w && py >= y && py <= y + h;
}

/** RGBA pixels, row-major. */
function draw() {
  const px = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const fx = x + (sx + 0.5) / SAMPLES;
          const fy = y + (sy + 0.5) / SAMPLES;
          let color = null;
          for (const s of SHAPES) if (inside(s, fx, fy)) color = s.color;
          if (color) {
            r += color[0];
            g += color[1];
            b += color[2];
            a += 1;
          }
        }
      }
      const i = (y * SIZE + x) * 4;
      if (a > 0) {
        px[i] = Math.round(r / a);
        px[i + 1] = Math.round(g / a);
        px[i + 2] = Math.round(b / a);
        px[i + 3] = Math.round((255 * a) / (SAMPLES * SAMPLES));
      }
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Scanlines as stored in the PNG: each row is a filter byte (0) and the row's RGBA pixels. */
export function iconScanlines() {
  const px = draw();
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
  for (let y = 0; y < SIZE; y++) px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
  return raw;
}

/** The decompressed image data of a PNG file (its IDAT chunks inflated). */
export function pngScanlines(png) {
  const parts = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const len = png.readUInt32BE(at);
    if (png.subarray(at + 4, at + 8).toString('ascii') === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + len));
    at += 12 + len;
  }
  return inflateSync(Buffer.concat(parts));
}

/** The icon as PNG bytes. */
export function iconPng() {
  const raw = iconScanlines();
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const png = iconPng();
  if (process.argv[2] === '--check') {
    let have = null;
    try {
      have = readFileSync(ICON);
    } catch {
      // missing
    }
    let same = false;
    try {
      same = have !== null && have.subarray(16, 24).equals(png.subarray(16, 24)) && pngScanlines(have).equals(iconScanlines());
    } catch {
      // not a PNG
    }
    if (!same) {
      console.error('plugin/.claude-plugin/icon.png is missing or differs from tools/make-icon.mjs. Run "node tools/make-icon.mjs".');
      process.exit(1);
    }
    console.log('plugin/.claude-plugin/icon.png is current');
  } else {
    writeFileSync(ICON, png);
    console.log(`wrote plugin/.claude-plugin/icon.png (${png.length} bytes)`);
  }
}
