'use strict';

/**
 * Gemini rate limiter for Netlify Functions — global blob CAS across all instances.
 */
let getStore = () => { throw new Error('blobs unavailable'); };
let STORE_NAME = 'lexicoil';
try {
  ({ getStore } = require('@netlify/blobs'));
  ({ STORE_NAME } = require('./blobStore.js'));
} catch (_) { /* offline/local without deps: in-memory limiter only */ }
const {
  acquire: acquireCore,
  readUsage,
  remainingTodayFromUsage,
  DailyQuotaError,
  isDailyQuotaMessage,
  rpmLimit,
  rpdLimit,
  USAGE_BLOB_KEY,
} = require('./geminiRateLimitCore.js');

function getRateLimitStore() {
  try {
    return getStore(STORE_NAME);
  } catch (err) {
    console.warn('[gemini-ratelimit] blob store unavailable:', err.message);
    return null;
  }
}

const memStoreData = new Map();
let memEtagSeq = 0;
const memStore = {
  async get(key) { return memStoreData.get(key)?.data || null; },
  async getWithMetadata(key) {
    const e = memStoreData.get(key);
    return e ? { data: e.data, etag: e.etag } : null;
  },
  async setJSON(key, value, opts) {
    const existing = memStoreData.get(key);
    if (opts?.onlyIfNew && existing) return { modified: false };
    if (opts?.onlyIfMatch && (!existing || existing.etag !== opts.onlyIfMatch)) return { modified: false };
    memStoreData.set(key, { data: value, etag: `mem-${++memEtagSeq}` });
    return { modified: true };
  },
};

async function acquire() {
  if (process.env.GEMINI_RATE_LIMIT_SKIP === '1' || process.env.GEMINI_RATE_LIMIT_SKIP === 'true') {
    return { skipped: true };
  }
  const store = getRateLimitStore();
  if (!store) {
    // Fail closed in production (no unmetered spend); in-memory limiter
    // only for explicit local/test runs.
    if (process.env.GEMINI_RATE_LIMIT_MEMORY === '1' || process.env.NETLIFY_DEV === 'true') {
      return acquireCore(memStore);
    }
    throw new Error('gemini_ratelimit_requires_blob_store');
  }
  return acquireCore(store);
}

async function remainingToday() {
  const store = getRateLimitStore();
  if (!store) return remainingTodayFromUsage({ count: 0 });
  const usage = await readUsage(store);
  return remainingTodayFromUsage(usage);
}

module.exports = {
  acquire,
  remainingToday,
  DailyQuotaError,
  isDailyQuotaMessage,
  rpmLimit,
  rpdLimit,
  USAGE_BLOB_KEY,
};
