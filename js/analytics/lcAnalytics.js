/**
 * GA4 funnel analytics (taxonomy v2) — no-op unless analytics consent is granted.
 * Only allowlisted slug metadata is sent: never email, name, user text,
 * prompts, transcripts, answers, tokens or sensitive ids. UTM/source values
 * are short slugs, stored in sessionStorage only after consent. Dedupe keys
 * are hashed before storage. Canonical certifications: goethe_b1/cambridge_b1;
 * certification-required events are dropped when it cannot be determined.
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : {};
  var TAXONOMY_VERSION = 2;
  var EVENTS = Object.freeze({
    landing_view: { certification: 'optional' },
    pricing_viewed: { certification: 'optional' },
    demo_started: { certification: 'required' },
    demo_completed: { certification: 'required' },
    signup_started: { certification: 'optional' },
    signup_completed: { certification: 'optional', dedupe: 'persistent' },
    onboarding_completed: { certification: 'required', dedupe: 'persistent' },
    certification_selected: { certification: 'required' },
    first_exam_started: { certification: 'required', dedupe: 'persistent' },
    first_exam_completed: { certification: 'required', dedupe: 'persistent' },
    exam_started: { certification: 'required' },
    exam_completed: { certification: 'required' },
    word_saved: { certification: 'required' },
    personalized_practice_viewed: { certification: 'required' },
    personalized_practice_started: { certification: 'required' },
    personalized_practice_completed: { certification: 'required' },
    personalized_exam_generated: { certification: 'required' },
    paywall_viewed: { certification: 'optional' },
    upgrade_clicked: { certification: 'optional' },
    checkout_started: { certification: 'optional', dedupe: 'session' },
    checkout_completed: { certification: 'optional', dedupe: 'persistent' },
    subscription_cancelled: { certification: 'optional', dedupe: 'persistent' },
    billing_portal_opened: { certification: 'optional' },
    ai_error_shown: { certification: 'optional' },
    audio_play_succeeded: { certification: 'required' },
    audio_play_failed: { certification: 'required' },
    content_quarantined: { certification: 'required' },
    exam_unavailable: { certification: 'required' },
    quota_exhausted: { certification: 'optional' },
    credits_exhausted: { certification: 'optional' },
  });
  var ALLOWED_PROPS = ['certification','plan','source','utm_source','utm_medium','utm_campaign','exam_type','step','error_code','device_class','score','module','surface','taxonomy_version'];
  var PLANS = { free:1, pro:1, pro_max:1, guest:1, credits:1, unknown:1 };
  var CERTIFICATIONS = { goethe_b1:1, cambridge_b1:1 };
  var SAFE_ERROR_CODES = { ai_unavailable:1, try_again_later:1, ai_credits_exhausted:1, quota_exceeded:1, personal_pool_quota_exhausted:1, invalid_request:1, audio_unavailable:1, exam_library_unavailable:1, content_quarantined:1, checkout_failed:1, portal_failed:1, pro_required:1, rate_limited:1, login_required:1, unknown:1 };
  var CONTEXT_KEY = 'lc_analytics_ctx_v2';
  var DEDUPE_PREFIX = 'lc_analytics_seen_v2:';

  function hasAnalyticsConsent() {
    return typeof root.lcConsent !== 'undefined' && root.lcConsent.granted('analytics');
  }
  function slug(value, max) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    var v = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
    return /^[a-z0-9_]{1,64}$/.test(v) ? v.slice(0, max || 64) : '';
  }
  function certificationFrom(input) {
    if (!input) return '';
    if (typeof input === 'string') {
      var direct = slug(input);
      return CERTIFICATIONS[direct] ? direct : '';
    }
    var cert = slug(input.certification || '');
    if (CERTIFICATIONS[cert]) return cert;
    if (String(input.level || '').trim().toUpperCase() !== 'B1') return '';
    var lang = slug(input.lang || input.subject || '');
    return lang === 'de' ? 'goethe_b1' : lang === 'en' ? 'cambridge_b1' : '';
  }
  function currentPlan() {
    var plan = '';
    try { plan = slug(root.S && root.S.plan); } catch (_) {}
    if (PLANS[plan]) return plan;
    try { if (root.Auth && root.Auth.isGuest && root.Auth.isGuest()) return 'guest'; } catch (_) {}
    return 'unknown';
  }
  function deviceClass() {
    var w = typeof root.innerWidth === 'number' ? root.innerWidth : 0;
    return !w ? 'unknown' : w < 768 ? 'mobile' : w < 1100 ? 'tablet' : 'desktop';
  }
  function storage(kind) {
    try {
      var s = kind === 'persistent' ? root.localStorage : root.sessionStorage;
      return s && typeof s.getItem === 'function' ? s : null;
    } catch (_) { return null; }
  }
  function captureContext() {
    if (!hasAnalyticsConsent()) return {};
    var ctx = {};
    try {
      var stored = storage('session');
      if (stored) ctx = JSON.parse(stored.getItem(CONTEXT_KEY) || '{}') || {};
    } catch (_) { ctx = {}; }
    try {
      var query = {};
      String((root.location && root.location.search) || '').replace(/^\?/, '').split('&').forEach(function (pair) {
        var i = pair.indexOf('=');
        if (i > 0) {
          try { query[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' ')); } catch (_) {}
        }
      });
      ['utm_source','utm_medium','utm_campaign','source'].forEach(function (key) {
        var v = slug(query[key] || '');
        if (v) ctx[key] = v;
      });
      var cert = certificationFrom(query.certification || '');
      if (cert) ctx.certification = cert;
      var path = String((root.location && root.location.pathname) || '');
      if (/goethe[-_]b1/.test(path)) ctx.certification = 'goethe_b1';
      if (/cambridge[-_]b1/.test(path)) ctx.certification = 'cambridge_b1';
    } catch (_) {}
    var clean = {};
    ['utm_source','utm_medium','utm_campaign','source','certification'].forEach(function (key) {
      var v = key === 'certification' ? certificationFrom(ctx[key]) : slug(ctx[key]);
      if (v) clean[key] = v;
    });
    try {
      var session = storage('session');
      if (session && Object.keys(clean).length) session.setItem(CONTEXT_KEY, JSON.stringify(clean));
    } catch (_) {}
    return clean;
  }
  function sanitizeParams(name, params) {
    var input = params && typeof params === 'object' ? params : {};
    var ctx = captureContext();
    var out = { taxonomy_version: TAXONOMY_VERSION, device_class: deviceClass() };
    // Explicit lang/level wins over captured context: an A2 exam must not
    // inherit goethe_b1 from the landing URL it arrived through.
    var cert = certificationFrom(input) ||
      ((input.lang || input.subject || input.level) ? '' : certificationFrom(ctx.certification));
    if (cert) out.certification = cert;
    var plan = slug(input.plan || '');
    out.plan = PLANS[plan] ? plan : currentPlan();
    ALLOWED_PROPS.forEach(function (key) {
      if (['certification','plan','device_class','taxonomy_version','score','error_code'].indexOf(key) >= 0) return;
      var v = slug(input[key] != null ? input[key] : ctx[key]);
      if (v) out[key] = v;
    });
    if (input.error_code != null) {
      var code = slug(input.error_code);
      out.error_code = SAFE_ERROR_CODES[code] ? code : 'unknown';
    }
    if (typeof input.score === 'number' && Number.isFinite(input.score)) {
      out.score = Math.max(0, Math.min(100, Math.round(input.score)));
    }
    if (Array.isArray(input.module)) {
      var modules = input.module.map(function (m) { return slug(m, 24); }).filter(Boolean);
      if (modules.length) out.module = modules.join('_').slice(0, 64);
    }
    return out;
  }
  function hashKey(value) {
    var h = 2166136261, s = String(value);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function alreadySeen(name, dedupeKey, scope) {
    var store = storage(scope);
    if (!store) return false;
    var key = DEDUPE_PREFIX + name + ':' + hashKey(dedupeKey);
    try {
      if (store.getItem(key)) return true;
      store.setItem(key, '1');
    } catch (_) { return false; }
    return false;
  }
  function track(name, params, options) {
    var eventName = slug(name), def = EVENTS[eventName];
    if (!def || !hasAnalyticsConsent() || typeof root.gtag !== 'function') return false;
    var payload = sanitizeParams(eventName, params);
    if (def.certification === 'required' && !payload.certification) return false;
    var opts = options && typeof options === 'object' ? options : {};
    var scope = opts.dedupeScope || def.dedupe || '';
    if (scope && opts.dedupeKey != null && String(opts.dedupeKey) !== '' &&
        alreadySeen(eventName, opts.dedupeKey, scope)) return false;
    root.gtag('event', eventName, payload);
    return true;
  }
  function props(input, extra) {
    var out = {};
    if (input && typeof input === 'object') Object.keys(input).forEach(function (k) { out[k] = input[k]; });
    else if (typeof input === 'string') out.certification = input;
    if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
    return out;
  }
  function langProps(lang, level, extra) { return props({ lang: lang, level: level || 'B1' }, extra); }

  var api = {
    TAXONOMY_VERSION: TAXONOMY_VERSION,
    EVENTS: EVENTS,
    hasAnalyticsConsent: hasAnalyticsConsent,
    certificationFrom: certificationFrom,
    sanitizeParams: sanitizeParams,
    track: track,
    trackEvent: track,
    trackLandingView: function (i) { return track('landing_view', props(i)); },
    trackPricingViewed: function (i) { return track('pricing_viewed', props(i)); },
    trackDemoStarted: function (i) { return track('demo_started', props(i)); },
    trackDemoCompleted: function (i) { return track('demo_completed', props(i)); },
    trackSignupStarted: function (i) { return track('signup_started', props(i)); },
    trackSignupCompleted: function (i, key) { return track('signup_completed', props(i), { dedupeKey: key || 'account' }); },
    trackOnboardingCompleted: function (i) { var p = props(i); return track('onboarding_completed', p, { dedupeKey: certificationFrom(p) || 'account' }); },
    trackCertificationSelected: function (i) { return track('certification_selected', props(i)); },
    trackFirstExamStarted: function (i) { var p = props(i); return track('first_exam_started', p, { dedupeKey: certificationFrom(p) }); },
    trackFirstExamCompleted: function (i) { var p = props(i); return track('first_exam_completed', p, { dedupeKey: certificationFrom(p) }); },
    trackExamStarted: function (lang, level, extra) {
      var p = langProps(lang, level, extra), sent = track('exam_started', p);
      if (sent) api.trackFirstExamStarted(p);
      return sent;
    },
    trackExamCompleted: function (lang, level, score, extra) {
      var p = langProps(lang, level, extra);
      if (typeof score === 'number') p.score = score;
      var sent = track('exam_completed', p);
      if (sent) {
        api.trackFirstExamCompleted(p);
        if (p.exam_type === 'personalized') track('personalized_practice_completed', p);
      }
      return sent;
    },
    trackWordSaved: function (i) { return track('word_saved', props(i)); },
    trackPersonalizedPracticeViewed: function (i) { return track('personalized_practice_viewed', props(i)); },
    trackPersonalizedPracticeStarted: function (i) { return track('personalized_practice_started', props(i)); },
    trackPersonalizedPracticeCompleted: function (i) { return track('personalized_practice_completed', props(i)); },
    trackPersonalizedExamGenerated: function (moduleOrSkills, input) {
      var p = props(input, { module: moduleOrSkills, exam_type: 'personalized' });
      var sent = track('personalized_exam_generated', p);
      if (sent) track('personalized_practice_started', p);
      return sent;
    },
    trackPaywallViewed: function (i) { return track('paywall_viewed', props(i)); },
    trackUpgradeClicked: function (plan, input) { return track('upgrade_clicked', props(input, { plan: plan || 'pro' })); },
    trackCheckoutStarted: function (input, key) {
      var p = props(input);
      return track('checkout_started', p, { dedupeKey: key || ('checkout:' + (slug(p.plan) || 'pro') + ':' + (certificationFrom(p) || 'any')) });
    },
    trackCheckoutCompleted: function (i, key) { return track('checkout_completed', props(i), { dedupeKey: key || 'subscription' }); },
    trackSubscriptionCancelled: function (i, key) { return track('subscription_cancelled', props(i), { dedupeKey: key || 'subscription' }); },
    trackBillingPortalOpened: function (i) { return track('billing_portal_opened', props(i)); },
    trackAiErrorShown: function (errorCode, input) {
      var code = slug(errorCode);
      if (code === 'ai_credits_exhausted') track('credits_exhausted', props(input, { error_code: code }));
      if (code === 'quota_exceeded' || code === 'personal_pool_quota_exhausted') track('quota_exhausted', props(input, { error_code: code }));
      return track('ai_error_shown', props(input, { error_code: code || 'unknown' }));
    },
    trackAudioPlaySucceeded: function (i) { return track('audio_play_succeeded', props(i)); },
    trackAudioPlayFailed: function (i) { return track('audio_play_failed', props(i, { error_code: 'audio_unavailable' })); },
    trackContentQuarantined: function (i) { return track('content_quarantined', props(i, { error_code: 'content_quarantined' })); },
    trackExamUnavailable: function (i) { return track('exam_unavailable', props(i, { error_code: 'exam_library_unavailable' })); },
    trackQuotaExhausted: function (i) { return track('quota_exhausted', props(i, { error_code: 'quota_exceeded' })); },
    trackCreditsExhausted: function (i) { return track('credits_exhausted', props(i, { error_code: 'ai_credits_exhausted' })); },
    trackSignUp: function (i) { return api.trackSignupCompleted(i); },
  };
  root.LcAnalytics = Object.freeze(api);
  if (typeof module !== 'undefined') module.exports = root.LcAnalytics;
})();
