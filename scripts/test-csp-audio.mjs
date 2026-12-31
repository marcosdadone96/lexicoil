#!/usr/bin/env node
/**
 * Listening clips reach the player as blob: (playMp3Base64) or data: URLs. Without media-src the
 * CSP falls back to default-src 'self' and the browser rejects every clip, although all 1,587 are
 * in Blobs (31 dic 2026: "Media load rejected by URL safety check" in production).
 * Run: node scripts/test-csp-audio.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const policies = [...read('netlify.toml').matchAll(/Content-Security-Policy\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
assert.ok(policies.length, 'netlify.toml has no CSP');
for (const csp of policies) {
  const media = csp.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === 'media-src');
  assert.ok(media, 'CSP without media-src blocks all listening audio');
  for (const src of ["'self'", 'blob:', 'data:']) assert.ok(media.includes(src), `media-src needs ${src}`);
}
const audio = read('js/bootstrap/audio.js');
assert.match(audio, /createObjectURL/, 'playback path changed: review media-src');
console.log('OK: CSP lets the listening clips play');
