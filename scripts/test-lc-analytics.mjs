#!/usr/bin/env node
/** GA config singleton + LcAnalytics consent gate (no browser). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const analyticsConfig = require(path.join(ROOT, 'js/ui/consent/analyticsConfig.js'));
assert.equal(analyticsConfig.GA_MEASUREMENT_ID, 'G-RTQJVSZBKC', 'GA id centralized');

const gaSrc = fs.readFileSync(path.join(ROOT, 'js/ui/consent/googleAnalytics.js'), 'utf8');
assert.match(gaSrc, /LC_ANALYTICS/, 'googleAnalytics reads LC_ANALYTICS');

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
assert.match(indexHtml, /analyticsConfig\.js/, 'app loads analyticsConfig');
assert.match(indexHtml, /lcAnalytics\.js/, 'app loads lcAnalytics');

const landingLayout = fs.readFileSync(path.join(ROOT, 'landing/src/app/layout.tsx'), 'utf8');
assert.match(landingLayout, /analyticsConfig\.js/, 'landing loads analyticsConfig');
assert.match(landingLayout, /lcAnalytics\.js/, 'landing loads lcAnalytics');
const demoHtml = fs.readFileSync(path.join(ROOT, 'demo.html'), 'utf8');
assert.match(demoHtml, /lcAnalytics\.js/, 'demo loads lcAnalytics');
assert.match(demoHtml, /trackDemoStarted/, 'demo tracks start');
assert.match(demoHtml, /trackDemoCompleted/, 'demo tracks completion');

function loadLcAnalytics(consentState) {
  const gtagCalls = [];
  const store = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  };
  const sandbox = {
    window: {
      innerWidth: 1280,
      location: { search: '?utm_source=Beta-List&utm_campaign=goethe launch&email=a@b.c', pathname: '/exams/goethe-b1' },
      sessionStorage: store(),
      localStorage: store(),
      lcConsent: {
        granted(cat) {
          if (cat === 'analytics') return !!consentState?.analytics;
          return true;
        },
      },
      gtag: (...args) => {
        gtagCalls.push(args);
      },
    },
    SubjectMeta: {
      get(lang) {
        return { board: lang === 'en' ? 'Cambridge English' : 'Goethe-Institut' };
      },
    },
    module: { exports: {} },
  };
  sandbox.window.LcAnalytics = sandbox.window;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/analytics/lcAnalytics.js'), 'utf8'), sandbox);
  return { LcAnalytics: sandbox.window.LcAnalytics, gtagCalls };
}

{
  const { LcAnalytics, gtagCalls } = loadLcAnalytics({ analytics: false });
  LcAnalytics.trackExamStarted('de', 'B1');
  LcAnalytics.trackSignUp();
  assert.equal(gtagCalls.length, 0, 'no gtag when analytics consent denied');
}

{
  const { LcAnalytics, gtagCalls } = loadLcAnalytics({ analytics: true });
  LcAnalytics.trackExamStarted('de', 'B1', { email: 'a@b.c', prompt: 'secret text', source: 'beta_list' });
  assert.equal(gtagCalls[0][0], 'event');
  assert.equal(gtagCalls[0][1], 'exam_started');
  assert.equal(gtagCalls[0][2].certification, 'goethe_b1');
  assert.equal(gtagCalls[0][2].taxonomy_version, 2);
  assert.equal(gtagCalls[0][2].utm_source, 'beta_list');
  assert.ok(!('email' in gtagCalls[0][2]) && !('prompt' in gtagCalls[0][2]), 'no PII in params');
  assert.equal(gtagCalls[1][1], 'first_exam_started', 'first exam derived once');
  LcAnalytics.trackExamStarted('de', 'B1');
  assert.equal(gtagCalls.filter((c) => c[1] === 'first_exam_started').length, 1, 'first exam deduped');
  assert.equal(LcAnalytics.trackExamStarted('de', 'A2'), false, 'non-B1 dropped from B1 funnel');
  assert.equal(LcAnalytics.track('not_a_real_event', { certification: 'goethe_b1' }), false, 'unknown event dropped');
  LcAnalytics.trackAiErrorShown('provider exploded: billing secret', { lang: 'en', level: 'B1' });
  const aiErr = gtagCalls.at(-1);
  assert.equal(aiErr[1], 'ai_error_shown');
  assert.equal(aiErr[2].error_code, 'unknown', 'unsafe error code mapped to unknown');
  assert.equal(aiErr[2].certification, 'cambridge_b1');
  LcAnalytics.trackSignupCompleted({ lang: 'en', level: 'B1' });
  LcAnalytics.trackSignupCompleted({ lang: 'en', level: 'B1' });
  assert.equal(gtagCalls.filter((c) => c[1] === 'signup_completed').length, 1, 'signup deduped');
  LcAnalytics.trackCheckoutStarted({ plan: 'pro' });
  LcAnalytics.trackCheckoutStarted({ plan: 'pro' });
  assert.equal(gtagCalls.filter((c) => c[1] === 'checkout_started').length, 1, 'checkout deduped per session');
  for (const name of ['landing_view','demo_started','demo_completed','onboarding_completed','paywall_viewed','checkout_completed','billing_portal_opened','audio_play_failed','content_quarantined']) {
    assert.ok(LcAnalytics.EVENTS[name], `taxonomy has ${name}`);
  }
}

function loadGoogleAnalytics(consentState) {
  const scripts = [];
  const sandbox = {
    window: {
      LC_ANALYTICS: { GA_MEASUREMENT_ID: 'G-RTQJVSZBKC' },
      dataLayer: [],
      lcConsent: {
        granted(cat) {
          if (cat === 'analytics') return !!consentState?.analytics;
          return true;
        },
        whenGranted(cat, fn) {
          if (cat === 'analytics' && consentState?.analytics && typeof fn === 'function') fn();
        },
        onReady(fn) {
          if (typeof fn === 'function') fn(consentState);
        },
      },
      document: {
        readyState: 'complete',
        head: { appendChild(el) { scripts.push(el); } },
        addEventListener() {},
        createElement(tag) {
          return { async: false, src: '', onload: null, tagName: tag };
        },
      },
    },
    document: null,
  };
  sandbox.window.document = sandbox.window.document;
  sandbox.document = sandbox.window.document;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/ui/consent/googleAnalytics.js'), 'utf8'), sandbox);
  return { scripts, window: sandbox.window };
}

{
  const { scripts } = loadGoogleAnalytics({ analytics: false });
  assert.equal(scripts.length, 0, 'gtag.js not injected without analytics consent');
}

{
  const { scripts } = loadGoogleAnalytics({ analytics: true });
  assert.equal(scripts.length, 1, 'gtag.js injected after analytics consent');
  assert.match(String(scripts[0].src), /G-RTQJVSZBKC/, 'loads configured measurement id');
}

console.log('OK   analytics config + consent-gated events');
