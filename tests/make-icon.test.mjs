import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ICON, iconPng, iconScanlines, pngScanlines } from '../tools/make-icon.mjs';

test('the icon is a 512×512 RGBA PNG', () => {
  const png = iconPng();
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(png.readUInt32BE(16), 512);
  assert.equal(png.readUInt32BE(20), 512);
  assert.equal(png[25], 6);
});

test('the committed icon has the pixels tools/make-icon.mjs draws', () => {
  const have = readFileSync(ICON);
  assert.equal(have.readUInt32BE(16), 512);
  assert.ok(pngScanlines(have).equals(iconScanlines()));
});
