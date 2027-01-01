/** Free plan — one certification combo, 5 official mocks/month.
 * Beta exception: while the no-AI beta is on (LcAiMode.aiLive() === false),
 * every beta account can practise BOTH Goethe B1 and Cambridge B1 so reviewers
 * can complete both certifications. Turning AI live restores Free = one
 * certification, Pro = both, with no data migration (freeCombo is kept). */
(function (global) {
  const LS_COMBO = 'lc_pending_combo';
  const DEFAULT = { lang: 'de', level: 'B1' };

  function isGuest() {
    return typeof Auth !== 'undefined' && Auth.isGuest && Auth.isGuest();
  }

  function betaBothCertifications() {
    return typeof LcAiMode !== 'undefined' && !LcAiMode.aiLive();
  }

  function isFreeAccount() {
    return typeof S !== 'undefined' && S.plan === 'free' && !isGuest();
  }

  function normalizeCombo(raw) {
    const lang = String(raw?.lang || raw?.subject || '').trim().toLowerCase();
    const level = String(raw?.level || '').trim().toUpperCase();
    // Commercial catalogue freeze: only Goethe B1 and Cambridge B1 are sold.
    // Legacy/non-launch combos fall back to Goethe B1 instead of unlocking an unoffered level.
    if (['de', 'en'].includes(lang) && level === 'B1') {
      return { lang, level };
    }
    return { ...DEFAULT };
  }

  function comboLabel(combo) {
    const c = normalizeCombo(combo);
    if (typeof ExamProfile !== 'undefined') return ExamProfile.certLabel(c.lang, c.level);
    if (c.lang === 'de') return `Goethe ${c.level}`;
    return `Cambridge ${c.level}`;
  }

  function getFreeCombo() {
    if (typeof S !== 'undefined' && S.freeCombo) return normalizeCombo(S.freeCombo);
    return null;
  }

  function readPendingCombo() {
    try {
      const raw = localStorage.getItem(LS_COMBO);
      if (!raw) return null;
      return normalizeCombo(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function savePendingCombo(combo) {
    localStorage.setItem(LS_COMBO, JSON.stringify(normalizeCombo(combo)));
  }

  function clearPendingCombo() {
    localStorage.removeItem(LS_COMBO);
  }

  function readRegisterComboFromForm() {
    const certEl = document.getElementById('rCert');
    const levelEl = document.getElementById('rLevel');
    if (certEl && levelEl) {
      return normalizeCombo({ lang: certEl.value, level: levelEl.value });
    }
    const active =
      typeof ExamProfile !== 'undefined' ? ExamProfile.getActive() : null;
    if (active) return normalizeCombo({ lang: active.subject, level: active.level });
    return readPendingCombo() || { ...DEFAULT };
  }

  function lockProfilesToCombo(combo) {
    if (typeof ExamProfile === 'undefined') return;
    const c = normalizeCombo(combo);
    const id = `${c.lang}_${c.level}`;
    const profile = {
      id,
      subject: c.lang,
      level: c.level,
      label: comboLabel(c),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    localStorage.setItem('lc_profiles', JSON.stringify([profile]));
    localStorage.setItem('lc_active_profile', id);
    localStorage.setItem('lc_goal', JSON.stringify({ subject: c.lang, level: c.level }));
    if (typeof S !== 'undefined') {
      S.subject = c.lang;
      S.level = c.level;
    }
    if (typeof renderProfileBar === 'function') renderProfileBar();
  }

  function lockProfilesToBothCertifications(activeCombo) {
    if (typeof ExamProfile === 'undefined') return;
    const active = normalizeCombo(activeCombo);
    const profiles = ['de', 'en'].map((lang) => ({
      id: `${lang}_B1`,
      subject: lang,
      level: 'B1',
      label: comboLabel({ lang, level: 'B1' }),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }));
    localStorage.setItem('lc_profiles', JSON.stringify(profiles));
    localStorage.setItem('lc_active_profile', `${active.lang}_B1`);
    localStorage.setItem('lc_goal', JSON.stringify({ subject: active.lang, level: 'B1' }));
    if (typeof S !== 'undefined') {
      S.subject = active.lang;
      S.level = 'B1';
    }
    if (typeof renderProfileBar === 'function') renderProfileBar();
  }

  function applyFreeCombo(user) {
    if (!user || user.guest || user.pro || user.plan === 'pro') {
      if (typeof S !== 'undefined') S.freeCombo = null;
      return;
    }
    const combo = normalizeCombo(user.freeCombo || readPendingCombo() || DEFAULT);
    if (typeof S !== 'undefined') S.freeCombo = combo;
    if (betaBothCertifications()) lockProfilesToBothCertifications(combo);
    else lockProfilesToCombo(combo);
    clearPendingCombo();
  }

  function canAccessCombo(lang, level) {
    if (betaBothCertifications() && ['de', 'en'].includes(lang) && level === 'B1') return true;
    if (!isFreeAccount()) return true;
    const fc = getFreeCombo() || DEFAULT;
    return fc.lang === lang && fc.level === level;
  }

  function requireProForCombo(lang, level, opts) {
    if (canAccessCombo(lang, level)) return true;
    const msg =
      (opts && opts.message) ||
      `Free accounts include one certification (${comboLabel(getFreeCombo())}). Upgrade to Pro for both Goethe B1 and Cambridge B1.`;
    if (typeof notify === 'function') notify(msg, 'warn', 6000);
    else if (typeof lcToast === 'function') lcToast(msg, 'warn', 6000);
    if (typeof showUpgrade === 'function') showUpgrade();
    return false;
  }

  global.FREE_COMBO_DEFAULT = DEFAULT;
  global.readRegisterComboFromForm = readRegisterComboFromForm;
  global.savePendingCombo = savePendingCombo;
  global.clearPendingCombo = clearPendingCombo;
  global.applyFreeCombo = applyFreeCombo;
  global.isFreeAccount = isFreeAccount;
  global.getFreeCombo = getFreeCombo;
  global.canAccessCombo = canAccessCombo;
  global.requireProForCombo = requireProForCombo;
  global.freeComboLabel = comboLabel;
  global.betaBothCertifications = betaBothCertifications;
})(typeof window !== 'undefined' ? window : globalThis);
