#!/usr/bin/env node
/** The first request of a container must read the pool concurrently, never one part at a time. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.POOL_SOURCE_MODE = process.env.POOL_SOURCE_MODE || 'blobs';
const { loadModuleSearchRows } = require('../netlify/functions/lib/poolSearchCache.js');

const N = 200;
const data = new Map();
for (let i = 0; i < N; i++) {
  const id = `cold-${i}`;
  const partKey = `reusable_part:xx:B1:lesen:${id}`;
  data.set(`reusable_part_idx:xx:B1:lesen:${id}`, { id, partKey, teil: 1, complete: true, verified: true });
  data.set(partKey, {
    id, teil: 1, complete: true, verified: true, disabled: i === 7,
    sem1VerifiedAt: i === 8 ? undefined : '2026-01-01', questions: [],
  });
}
let active = 0;
let peak = 0;
let partPeak = 0;
let partActive = 0;
const store = {
  list: async ({ prefix }) => ({ blobs: [...data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  get: async (key) => {
    const isPart = key.startsWith('reusable_part:');
    active++; if (isPart) partActive++;
    peak = Math.max(peak, active); partPeak = Math.max(partPeak, partActive);
    await new Promise((r) => setTimeout(r, 2));
    active--; if (isPart) partActive--;
    if (key.endsWith(':cold-9') && isPart) throw new Error('blob down');
    return data.get(key);
  },
};
const { rows } = await loadModuleSearchRows(store, 'xx', 'B1', 'lesen');
const ids = rows.map((r) => r.id);
assert.ok(partPeak > 20, `parts are read concurrently (peak ${partPeak})`);
assert.ok(peak <= 64, `bounded concurrency (peak ${peak})`);
for (const bad of ['cold-7', 'cold-8', 'cold-9']) assert.ok(!ids.includes(bad), `${bad} is not served`);
assert.equal(ids.length, N - 3);
console.log(`test-pool-cold-load: OK (peak ${partPeak} parts at once)`);
