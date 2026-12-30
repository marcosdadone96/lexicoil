#!/usr/bin/env node
/**
 * Unit checks for vocab-cache production helpers (cache identity + gates).
 * Executes netlify/functions/vocab-cache.js, no network/provider spend.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vocabCache = require(path.join(ROOT, 'netlify/functions/vocab-cache.js'));
const { cacheKey, servableCache, ALLOWED_PAIRS } = vocabCache._test;

assert.equal(cacheKey('de', 'en', 'Haus', 'Das Haus ist groß.'), cacheKey('de', 'en', '  haus ', 'Das Haus ist groß.'));
assert.notEqual(cacheKey('de', 'en', 'Haus', ''), cacheKey('de', 'es', 'Haus', ''));
assert.notEqual(
  cacheKey('de', 'es', 'Bank', 'Ich sitze auf der Bank im Park.'),
  cacheKey('de', 'es', 'Bank', 'Ich hebe Geld bei der Bank ab.'),
  'different senses/contexts must not share a cache entry',
);
assert.notEqual(cacheKey('de', 'es', 'Bank', '', 'noun', 'bank-bench'), cacheKey('de', 'es', 'Bank', '', 'noun', 'bank-financial'));
assert.ok(ALLOWED_PAIRS.has('de>es') && ALLOWED_PAIRS.has('en>es'));
assert.ok(!ALLOWED_PAIRS.has('xx>yy'));
assert.equal(servableCache({ translation: 'spam', source: 'dict' }), null, 'dict/MyMemory never served');
assert.equal(servableCache({ translation: 'https://spam.example', source: 'ai' }), null, 'junk never served');
assert.equal(servableCache({ translation: 'casa', source: 'ai' }).verified, false, 'legacy gloss is display-only');

const ev = (qs) => ({ httpMethod: 'GET', headers: {}, queryStringParameters: qs });
let res = await vocabCache.handler(ev({ action: 'lookup', from: 'de', to: 'es', text: 'Kinder', context: 'Die Kinder spielen.' }));
assert.equal(JSON.parse(res.body).reason, 'login_required_for_lookup', 'anonymous AI miss blocked');
res = await vocabCache.handler({ httpMethod: 'PUT', headers: {}, body: '{}' });
assert.equal(res.statusCode, 403, 'shared PUT disabled');

console.log('OK   vocab-cache production helpers + gates');
