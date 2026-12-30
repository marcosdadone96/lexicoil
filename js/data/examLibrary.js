/* Static exam library — curated JSON exams per subject/level */
const ExamLibrary = (() => {
  const CACHE = {};
  const AVAIL_PATH = 'data/exams/availability.json';
  const CANDIDATE_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  const LANGS = ['de', 'en', 'es'];

  let MANIFEST = null;
  let manifestPromise = null;
  /** Secondary HEAD probe cache (runtime file check). */
  const PROBE = {};

  /** @returns {'published'|'legacy'} */
  function examSourceMode() {
    return typeof getLexicoilExamSource === 'function' ? getLexicoilExamSource() : 'legacy';
  }

  function usesPublishedExams(subject, level) {
    return (
      examSourceMode() === 'published' &&
      typeof PublishedExamAdapter !== 'undefined' &&
      PublishedExamAdapter.supports(subject, level)
    );
  }

  /**
   * Opt-in preview of levels still marked `beta` in availability.json.
   * localStorage lets a developer keep it on across reloads without touching index.html,
   * which would flip beta levels on for every visitor of the deployed site.
   *   localStorage.setItem('lc_show_beta', '1')
   */
  function betaLevelsOptIn() {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem('lc_show_beta') === '1';
    } catch (_) {
      return false; // private mode / storage disabled
    }
  }

  function showBetaLevels() {
    if (typeof window !== 'undefined' && window.LEXICOIL_SHOW_BETA_LEVELS === true) return true;
    if (betaLevelsOptIn()) return true;
    if (typeof process !== 'undefined' && process.env && process.env.LEXICOIL_SHOW_BETA_LEVELS === '1') {
      return true;
    }
    return false;
  }

  function filePath(subject, level) {
    return `data/exams/${subject}_${level}.json`;
  }

  function cacheKey(subject, level) {
    return `${subject}_${level}`;
  }

  function buildEmptyManifest() {
    const m = {};
    for (const lang of LANGS) {
      m[lang] = {};
      for (const level of CANDIDATE_LEVELS) {
        m[lang][level] = { status: 'hidden', exams: 0 };
      }
    }
    return m;
  }

  function getManifestSync() {
    if (MANIFEST) return MANIFEST;
    if (typeof require !== 'undefined') {
      try {
        const fs = require('fs');
        const pathMod = require('path');
        const p = pathMod.join(process.cwd(), AVAIL_PATH);
        if (fs.existsSync(p)) {
          MANIFEST = JSON.parse(fs.readFileSync(p, 'utf8'));
          return MANIFEST;
        }
      } catch (_) {}
    }
    return null;
  }

  async function ensureManifest() {
    if (MANIFEST) return MANIFEST;
    if (manifestPromise) return manifestPromise;
    manifestPromise = (async () => {
      const sync = getManifestSync();
      if (sync) {
        MANIFEST = sync;
        return MANIFEST;
      }
      try {
        const res = await fetch(AVAIL_PATH, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        MANIFEST = await res.json();
        return MANIFEST;
      } catch (e) {
        if (typeof lcDebug !== 'undefined') lcDebug.warn('[ExamLibrary] availability manifest load failed:', e);
        MANIFEST = buildEmptyManifest();
        return MANIFEST;
      } finally {
        manifestPromise = null;
      }
    })();
    return manifestPromise;
  }

  function getStatus(subject, level) {
    const m = MANIFEST || getManifestSync();
    if (!m) return 'hidden';
    return m[subject]?.[level]?.status || 'hidden';
  }

  async function getExamCount(subject, level) {
    if (usesPublishedExams(subject, level)) {
      return PublishedExamAdapter.getExamCount(subject, level);
    }
    const m = MANIFEST || getManifestSync();
    return m?.[subject]?.[level]?.exams ?? 0;
  }

  function isSelectable(subject, level) {
    const st = getStatus(subject, level);
    if (st === 'live') return true;
    if (st === 'beta' && showBetaLevels()) return true;
    return false;
  }

  function hasLibrary(subject, level) {
    return isSelectable(subject, level);
  }

  async function probeLevel(subject, level) {
    const key = cacheKey(subject, level);
    if (PROBE[key] !== undefined) return PROBE[key];
    try {
      const ok = usesPublishedExams(subject, level)
        ? await PublishedExamAdapter.probeLevel(subject, level)
        : (await fetch(filePath(subject, level), { method: 'HEAD', cache: 'no-store' })).ok;
      PROBE[key] = ok;
      return PROBE[key];
    } catch (_) {
      PROBE[key] = false;
      return false;
    }
  }

  async function discoverLevels(subject) {
    await ensureManifest();
    const levels = CANDIDATE_LEVELS.filter((level) => isSelectable(subject, level));
    await Promise.all(
      levels.map(async (level) => {
        const ok = await probeLevel(subject, level);
        if (!ok && typeof lcDebug !== 'undefined') {
          lcDebug.warn(`[ExamLibrary] manifest selectable but HEAD failed: ${subject}_${level}`);
        }
      }),
    );
    return levels;
  }

  function unavailableError(subject, level) {
    const st = getStatus(subject, level);
    const err = new Error(
      st === 'beta'
        ? `Exams for ${subject.toUpperCase()} ${level} are in review and not available yet.`
        : `No curated exams for ${subject.toUpperCase()} ${level} yet.`,
    );
    err.code = 'exam_library_unavailable';
    err.status = st;
    if (typeof LcAnalytics !== 'undefined') LcAnalytics.trackExamUnavailable({ lang: subject, level: level, surface: 'exam_library' });
    return err;
  }

  async function loadExams(subject, level) {
    await ensureManifest();
    if (!isSelectable(subject, level)) {
      throw unavailableError(subject, level);
    }
    const key = cacheKey(subject, level);
    if (CACHE[key]) return CACHE[key];

    let exams;
    if (usesPublishedExams(subject, level)) {
      if (typeof lcDebug !== 'undefined') {
        lcDebug.log('[ExamLibrary] loading published exams for', subject, level);
      }
      exams = await PublishedExamAdapter.loadExams(subject, level);
    } else {
      const res = await fetch(filePath(subject, level));
      if (!res.ok) throw unavailableError(subject, level);
      exams = await res.json();
    }

    if (!Array.isArray(exams) || !exams.length) {
      const err = new Error(`Exam library is empty for ${subject} ${level}`);
      err.code = 'exam_library_unavailable';
      if (typeof LcAnalytics !== 'undefined') LcAnalytics.trackExamUnavailable({ lang: subject, level: level, surface: 'exam_library' });
      throw err;
    }
    // Fail-closed served-content gate (B1 commercial scope): an exam that
    // fails structure/material/key checks is quarantined, never served.
    const gate = typeof ServedContentGate !== 'undefined' ? ServedContentGate : null;
    if (gate && String(level).toUpperCase() === 'B1' && (subject === 'de' || subject === 'en')) {
      const { servable, quarantined } = gate.filterServableExams(exams, { lang: subject, level });
      if (quarantined.length && typeof console !== 'undefined') {
        console.warn('[ExamLibrary] quarantined served exams',
          quarantined.map((q) => ({ examId: q.examId, codes: q.issues.map((i) => i.code) })));
      }
      if (quarantined.length && typeof LcAnalytics !== 'undefined') {
        quarantined.forEach(() => LcAnalytics.trackContentQuarantined({ lang: subject, level: level, surface: 'exam_library' }));
      }
      if (!servable.length) {
        const err = new Error(`No servable exams for ${subject} ${level}`);
        err.code = 'exam_library_unavailable';
        throw err;
      }
      exams = servable;
    }
    CACHE[key] = exams;
    return exams;
  }

  async function pickExam(subject, level) {
    const exams = await loadExams(subject, level);
    const idx = Math.floor(Math.random() * exams.length);
    return JSON.parse(JSON.stringify(exams[idx]));
  }

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Pick a static exam not on cooldown; null if all are on cooldown. */
  async function pickExamExcluding(subject, level, isBurnedFn) {
    const exams = await loadExams(subject, level);
    for (const exam of shuffle(exams)) {
      if (typeof isBurnedFn === 'function' && isBurnedFn(exam)) continue;
      return JSON.parse(JSON.stringify(exam));
    }
    return null;
  }

  function availableLevels(subject) {
    if (!MANIFEST && !getManifestSync()) return [];
    return CANDIDATE_LEVELS.filter((level) => isSelectable(subject, level));
  }

  function advertisedLevels(subject) {
    if (showBetaLevels()) return [...CANDIDATE_LEVELS];
    return subject === 'de' || subject === 'en' ? ['B1'] : [];
  }

  function getLevelUiStatus(subject, level) {
    const st = getStatus(subject, level);
    if (st === 'live') return 'ready';
    if (st === 'beta' && showBetaLevels()) return 'ready';
    return 'soon';
  }

  return {
    AVAIL_PATH,
    CANDIDATE_LEVELS,
    ensureManifest,
    getManifestSync,
    getStatus,
    getExamCount,
    examSourceMode,
    usesPublishedExams,
    showBetaLevels,
    isSelectable,
    hasLibrary,
    pickExam,
    pickExamExcluding,
    loadExams,
    availableLevels,
    advertisedLevels,
    discoverLevels,
    probeLevel,
    getLevelUiStatus,
  };
})();

if (typeof window !== 'undefined') window.ExamLibrary = ExamLibrary;
if (typeof module !== 'undefined') module.exports = ExamLibrary;
