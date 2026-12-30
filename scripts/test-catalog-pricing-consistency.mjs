#!/usr/bin/env node
/** Commercial catalogue/pricing consistency: sell only Goethe B1 + Cambridge B1. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const availability = JSON.parse(read('data/exams/availability.json'));
const live = [];
for (const [lang, levels] of Object.entries(availability)) {
  for (const [level, row] of Object.entries(levels)) {
    if (row.status === 'live') live.push(`${lang}:${level}`);
  }
}
assert.deepEqual(live.sort(), ['de:B1', 'en:B1'], 'only Goethe B1 and Cambridge B1 may be live');

const buildAvailability = read('scripts/build-availability.mjs');
assert.match(buildAvailability, /COMMERCIAL_LIVE = new Set\(\['de:B1', 'en:B1'\]\)/);

const constants = read('landing/src/lib/constants.ts');
assert.match(constants, /\{ lang: 'de', level: 'B1' \}/);
assert.match(constants, /\{ lang: 'en', level: 'B1' \}/);
assert.doesNotMatch(constants, /lang: 'de', level: 'A2'/);
assert.match(constants, /priceLabel: 'EUR 0'/);
assert.match(constants, /examsPerMonth: 5/);
assert.match(constants, /aiCreditsPerMonth: 6/);
assert.match(constants, /poolPreview: 2/);
assert.match(constants, /priceLabel: 'EUR 13'/);
assert.match(constants, /aiCreditsRolloverMax: 50/);
assert.match(constants, /priceLabel: 'EUR 24'/);
assert.match(constants, /personalizedExam: 4/);
assert.doesNotMatch(constants, /goethe-a2|cambridge-b2|DELE/);

const publicFiles = [
  'landing/src/app/layout.tsx',
  'landing/src/components/seo/JsonLd.tsx',
  'landing/src/components/sections/HeroSection.tsx',
  'landing/src/components/sections/SocialProofSection.tsx',
  'landing/src/components/sections/PricingSection.tsx',
  'landing/src/components/sections/FAQSection.tsx',
  'landing/src/components/ui/AuthModal.tsx',
  'demo.html',
  'eliminado/demo-offline-app.js',
  'index.html',
  'terms.html',
  'js/lib/planPricing.js',
  'js/bootstrap/freePlan.js',
  'js/bootstrap/featureQuota.js',
  'js/ui/exam/examConfig.js',
  'js/ui/dashboard/dashboardUi.js',
  'scripts/assemble-dist.mjs',
];
const forbidden = [
  /Goethe A2/i,
  /\bDELE\b/,
  /all languages/i,
  /unlimited pool/i,
  /full pool access/i,
  /personalized exams 3/i,
  /3 AI credits each/i,
  /More CEFR levels/i,
  /more languages and levels/i,
];
for (const rel of publicFiles) {
  const content = read(rel);
  for (const re of forbidden) {
    assert.doesNotMatch(content, re, `${rel} must not contain ${re}`);
  }
}

const terms = read('terms.html');
const aiLive = /const AI_LIVE = true;/.test(read('js/config/aiMode.js'));
if (!aiLive) {
  // Free invite beta: terms must not sell plans that checkout blocks.
  for (const expected of ['invite-only beta for the first 50', 'both Goethe B1 and Cambridge B1', 'Pro is not on sale']) {
    assert.ok(terms.includes(expected), `terms.html must include: ${expected}`);
  }
  assert.doesNotMatch(terms, /EUR 13\/month|EUR 24\/month|AI credits per month/);
}
for (const expected of aiLive ? [
  'Goethe B1',
  'Cambridge B1 Preliminary',
  'EUR 0/month',
  '5 official mock exams per month',
  '6 AI credits per month',
  '2 curated pool exams',
  'EUR 13/month',
  '12 exam generations per month',
  '40 AI credits per month',
  'maximum balance of 50',
  'EUR 24/month',
  '150 AI credits per month',
  'personalized exam costs 4 AI credits',
  'renew monthly',
  'Manage subscription',
  'within 14 days of purchase',
] : []) {
  assert.ok(terms.includes(expected), `terms.html must include: ${expected}`);
}
assert.doesNotMatch(terms, /2 new exam generations|20 new exam generations/);

const serverCredits = read('netlify/functions/lib/aiCredits.js');
assert.match(serverCredits, /personal_exam:\s*4/);
const quota = read('netlify/functions/lib/quotaLib.js');
assert.match(quota, /FREE_MAX\s*=\s*5/);
assert.match(quota, /PRO_MAX\s*=\s*12/);

console.log('test-catalog-pricing-consistency: ok');
