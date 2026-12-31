#!/usr/bin/env node
/**
 * Listening clips reach the player as blob: (playMp3Base64) or data: URLs. Without media-src the
 * CSP falls back to default-src 'self' and the browser rejects every clip, although all 1,587 are
 * in Blobs (31 dic 2026: "Media load rejected by URL safety check" in production).
 * Run: node scripts/test-csp-audio.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { resolveServedExams } from './lib/servedExams.mjs';
import { ttsTextHash } from './lib/ttsCache.mjs';
import { ttsVoiceForLang } from './lib/ttsJobs.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const policies = [...read('netlify.toml').matchAll(/Content-Security-Policy\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
assert.ok(policies.length, 'netlify.toml has no CSP');
for (const csp of policies) {
  const media = csp.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === 'media-src');
  assert.ok(media, 'CSP without media-src blocks all listening audio');
  for (const src of ["'self'", 'blob:', 'data:']) assert.ok(media.includes(src), `media-src needs ${src}`);
}
const audio = read('js/bootstrap/audio.js');
assert.match(audio, /createObjectURL/, 'playback path changed: review media-src');

// The clip asked for must be the clip recorded: same split, same voice, same hash.
const require = createRequire(import.meta.url);
const LS = require('../js/bootstrap/listeningScript.js');
const slice = (src, from) => src.slice(src.indexOf(from), src.indexOf('\n}\n', src.indexOf(from)) + 2);
const ctx = { ListeningScript: LS, S: {}, _listeningInFlight: new Set(), document: { getElementById: () => null }, asked: [] };
ctx.playMultiVoiceSegments = async (segs, lang) => { segs.forEach((s) => ctx.asked.push([s.voice, s.text])); return true; };
ctx.fetchTtsAudio = async (text, voice) => { ctx.asked.push([voice, text]); return {}; };
ctx.playTtsHit = async () => true;
ctx.ttsVoiceForLang = ttsVoiceForLang;
vm.runInNewContext([slice(read('js/services/claudeClient.js'), 'function normalizeTtsQueryText'), slice(read('js/ui/exam/examRunner.js'), 'function resolveListeningContext'), slice(read('js/ui/exam/examRunner.js'), 'async function playListeningPassage')].join('\n'), ctx);
const recorded = new Set(JSON.parse(read('data/exams/tts-manifest-b1.json')).clips.map((c) => `${c.voice}:${c.hash}`));
let asked = 0;
for (const lang of ['de', 'en']) {
  for (const exam of (await resolveServedExams(lang, 'B1')).exams) {
    ctx.S = { examData: { lang, level: 'B1', horenParts: exam.horenParts } };
    ctx.asked = [];
    for (const [i, p] of (exam.horenParts || []).entries()) {
      for (const id of p.segments?.length ? p.segments.map((_, k) => `${i}_${k}`) : [String(i)]) await ctx.playListeningPassage(id, {});
    }
    assert.ok(ctx.asked.length, exam.id);
    asked += ctx.asked.length;
    const missing = ctx.asked.filter(([v, t]) => !recorded.has(`${v}:${ttsTextHash(t)}`));
    assert.equal(missing.length, 0, `${exam.id}: ${missing.length} clips not recorded, e.g. ${JSON.stringify(missing[0])}`);
  }
}
console.log(`OK: CSP lets the clips play and all ${asked} requests match a recorded clip`);
