/**
 * Merge local guest/device data with server sync payload (union, deduped).
 */
(function () {
  function fcKey(fc) {
    if (typeof VocabQuality !== 'undefined' && VocabQuality.identityKey) return VocabQuality.identityKey(fc);
    const w = String(fc?.word || '').trim().toLowerCase();
    const lang = String(fc?.sourceLang || fc?.lang || '').trim().toLowerCase();
    return lang ? `${w}|${lang}` : `legacy|${w}`;
  }

  // A future-dated updatedAt/deletedAt (skewed clock, poisoned payload)
  // must not win forever: clamp it to now before comparing.
  function safeTs(value) {
    if (typeof VocabQuality !== 'undefined' && VocabQuality.safeTimestamp) {
      return VocabQuality.safeTimestamp(value);
    }
    const ts = Number(value);
    return Number.isFinite(ts) && ts > 0 && ts <= Date.now() + 5 * 60 * 1000 ? ts : 0;
  }
  // Saved-practice ids embed their creation time (vq_<base36 ms>_<rand>).
  // Legacy entries without timestamps must not sort last and fall off the cap.
  function idTs(e) {
    const m = String(e?.id || '').match(/^[a-z]+_([0-9a-z]+)_/i);
    if (!m) return 0;
    const ts = parseInt(m[1], 36);
    return Number.isFinite(ts) && ts > 1577836800000 ? safeTs(ts) : 0;
  }
  function entryTs(e) {
    return safeTs(e?.updatedAt) || safeTs(e?.createdAt) || safeTs(e?.savedAt) || idTs(e);
  }

  function mergeFlashcards(local, server, tombstones) {
    if (typeof VocabQuality !== 'undefined' && VocabQuality.mergeCards) {
      return VocabQuality.mergeCards(local, server, tombstones);
    }
    const map = new Map();
    for (const fc of [...(server || []), ...(local || [])]) {
      if (!fc || !fc.word) continue;
      const key = fcKey(fc);
      const prev = map.get(key);
      const ts = entryTs(fc);
      const prevTs = prev ? entryTs(prev) : 0;
      if (!prev || ts >= prevTs) map.set(key, fc);
    }
    return [...map.values()].filter((fc) => !isFcTombstoned(fc, tombstones)).slice(0, 500);
  }

  function isFcTombstoned(fc, tombstones) {
    if (typeof VocabQuality !== 'undefined' && VocabQuality.isTombstoned) return VocabQuality.isTombstoned(fc, tombstones);
    const key = fcKey(fc);
    const fcTs = entryTs(fc);
    for (const t of tombstones || []) {
      if (String(t.key) === key && safeTs(t.deletedAt) >= fcTs) return true;
    }
    return false;
  }

  // QA #81/#82: the score was part of the key, so an exam whose score had been recalculated
  // was kept twice (100% and 48%) and readiness moved on every sync. Same attempt = one entry.
  function historyKey(h) {
    if (h?.id != null && h.id !== '') return `id:${h.id}`;
    return `${h?.date || h?.completedAt || ''}|${h?.level || ''}|${h?.lang || ''}|${h?.topic || ''}`;
  }

  /** Entry time: the id is the save timestamp and rescues dates that do not parse. */
  function historyTime(h) {
    const id = Number(h?.id);
    if (Number.isFinite(id) && id > 1e12) return id;
    const t = new Date(h?.date || h?.completedAt || 0).getTime();
    return Number.isFinite(t) ? t : 0;
  }

  function mergeHistory(local, server) {
    const seen = new Set();
    const out = [];
    // Local first: on a tie the sort is stable and the local copy (already recalculated) wins.
    const all = [...(local || []), ...(server || [])]
      .filter(Boolean)
      .sort((a, b) => historyTime(b) - historyTime(a));
    for (const h of all) {
      if (!h) continue;
      const k = historyKey(h);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(h);
      if (out.length >= 200) break;
    }
    return out;
  }

  const TOMBSTONE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

  function mergeTombstones(local, server) {
    const map = new Map();
    for (const t of [...(server || []), ...(local || [])]) {
      if (!t) continue;
      const mapKey = t.id != null ? `i:${t.id}` : t.key != null ? `k:${t.key}` : null;
      if (!mapKey) continue;
      const prev = map.get(mapKey);
      const ts = safeTs(t.deletedAt);
      const prevTs = prev ? safeTs(prev.deletedAt) : 0;
      if (!prev || ts >= prevTs) {
        map.set(
          mapKey,
          t.id != null
            ? { id: String(t.id), deletedAt: ts }
            : { key: String(t.key), deletedAt: ts },
        );
      }
    }
    const cutoff = Date.now() - TOMBSTONE_MAX_AGE_MS;
    return [...map.values()].filter((t) => t.deletedAt >= cutoff);
  }

  function savedExamTs(e) {
    return Number(e?.updatedAt) || Date.parse(e?.savedAtIso) || Date.parse(e?.savedAt) || Number(e?.id) || 0;
  }

  function isSavedExamTombstoned(e, tombstones) {
    const id = e?.id || e?.data?._savedId;
    if (!id) return true;
    const examTs = savedExamTs(e);
    for (const t of tombstones || []) {
      if (String(t.id) === String(id) && Number(t.deletedAt) >= examTs) return true;
    }
    return false;
  }

  function mergeSavedExams(local, server, tombstones) {
    const map = new Map();
    for (const e of [...(server || []), ...(local || [])]) {
      if (!e) continue;
      const id = e.id || e.data?._savedId;
      if (!id) continue;
      const sid = String(id);
      const prev = map.get(sid);
      const ts = savedExamTs(e);
      const prevTs = prev ? savedExamTs(prev) : 0;
      if (!prev || ts >= prevTs) map.set(sid, e);
    }
    return [...map.values()].filter((e) => !isSavedExamTombstoned(e, tombstones)).slice(0, 50);
  }

  function mergeSavedQuizzes(local, server, tombstones) {
    if (typeof SavedVocabQuizzes !== 'undefined' && SavedVocabQuizzes.mergeSavedQuizzes) {
      return SavedVocabQuizzes.mergeSavedQuizzes(local, server, tombstones);
    }
    const map = new Map();
    for (const q of [...(server || []), ...(local || [])]) {
      if (!q?.id) continue;
      const sid = String(q.id);
      const prev = map.get(sid);
      const ts = entryTs(q);
      const prevTs = prev ? entryTs(prev) : 0;
      if (!prev || ts >= prevTs) map.set(sid, q);
    }
    return [...map.values()]
      .filter((q) => !(tombstones || []).some(
        (t) => String(t.id) === String(q.id) && safeTs(t.deletedAt) >= entryTs(q),
      ))
      .slice(0, 30);
  }

  function goalTs(g) {
    if (!g) return 0;
    const u = Number(g.updatedAt);
    if (u) return u;
    const m = String(g.id || '').match(/goal_([a-z0-9]+)/i);
    if (m) return parseInt(m[1], 36) || 0;
    return 0;
  }

  function mergeGoals(local, server, tombstones) {
    const map = new Map();
    for (const g of [...(server || []), ...(local || [])]) {
      if (!g || !g.id) continue;
      const prev = map.get(g.id);
      if (!prev || goalTs(g) >= goalTs(prev)) map.set(g.id, prev ? {...prev, ...g} : g);
    }
    return [...map.values()]
      .filter((g) => !(tombstones || []).some((t) => String(t.id) === String(g.id) && safeTs(t.deletedAt) >= goalTs(g)))
      .slice(0, 50);
  }

  function mergeById(local, server, tombstones, cap) {
    const map = new Map();
    for (const e of [...(server || []), ...(local || [])]) {
      if (!e?.id) continue;
      const prev = map.get(String(e.id));
      if (!prev || entryTs(e) >= entryTs(prev)) map.set(String(e.id), prev ? {...prev, ...e} : e);
    }
    return [...map.values()]
      .filter((e) => !(tombstones || []).some((t) => String(t.id) === String(e.id) && safeTs(t.deletedAt) >= entryTs(e)))
      .sort((a, b) => entryTs(b) - entryTs(a))
      .slice(0, cap);
  }

  function mergeMastery(local, server) {
    if (typeof AnalyticsStore !== 'undefined' && AnalyticsStore.mergeProfiles) {
      return AnalyticsStore.mergeProfiles(local || { profiles: {} }, server || { profiles: {} });
    }
    const l = local && typeof local === 'object' ? local : { profiles: {} };
    const s = server && typeof server === 'object' ? server : { profiles: {} };
    return { profiles: { ...(s.profiles || {}), ...(l.profiles || {}) } };
  }

  function mergeNotebook(local, server) {
    const map = new Map();
    for (const t of [...(server?.tabs || []), ...(local?.tabs || [])]) {
      if (!t?.id) continue;
      const prev = map.get(t.id);
      const ts = Number(t.updatedAt) || 0;
      const prevTs = Number(prev?.updatedAt) || 0;
      if (!prev || ts >= prevTs) map.set(t.id, t);
    }
    return { tabs: [...map.values()].slice(0, 100) };
  }

  function sessionHasPayload(s) {
    return s && (s.examData || s.examSavedId || s.examDataRef);
  }

  function mergeActiveSessions(local, server) {
    const map = {};
    for (const [goalId, s] of Object.entries(local || {})) {
      if (sessionHasPayload(s) && goalId) map[goalId] = s;
    }
    for (const [goalId, s] of Object.entries(server || {})) {
      if (!sessionHasPayload(s) || !goalId) continue;
      const prev = map[goalId];
      const ts = Number(s.updatedAt) || 0;
      const prevTs = Number(prev?.updatedAt) || 0;
      if (!prev || ts >= prevTs) map[goalId] = s;
    }
    return map;
  }

  window.mergeSyncPayload = function mergeSyncPayload(local, server) {
    const l = local && typeof local === 'object' ? local : {};
    const s = server && typeof server === 'object' ? server : {};
    const deletedSavedExams = mergeTombstones(l.deletedSavedExams, s.deletedSavedExams);
    const deletedFlashcards = mergeTombstones(l.deletedFlashcards, s.deletedFlashcards);
    const deletedSavedQuizzes = mergeTombstones(l.deletedSavedQuizzes, s.deletedSavedQuizzes);
    const deletedGoals = mergeTombstones(l.deletedGoals, s.deletedGoals);
    const deletedSavedPhrases = mergeTombstones(l.deletedSavedPhrases, s.deletedSavedPhrases);
    const deletedSavedListening = mergeTombstones(l.deletedSavedListening, s.deletedSavedListening);
    const deletedSavedFlashcardSets = mergeTombstones(l.deletedSavedFlashcardSets, s.deletedSavedFlashcardSets);
    const activityLog = ActivityTrack.mergeActivity(l.activityLog, s.activityLog);
    return {
      flashcards: mergeFlashcards(l.flashcards, s.flashcards, deletedFlashcards),
      history: mergeHistory(l.history, s.history),
      savedExams: mergeSavedExams(l.savedExams, s.savedExams, deletedSavedExams),
      deletedSavedExams,
      savedQuizzes: mergeSavedQuizzes(l.savedQuizzes, s.savedQuizzes, deletedSavedQuizzes),
      deletedSavedQuizzes,
      deletedFlashcards,
      activityLog,
      studyTime: ActivityTrack.mergeStudyTime(l.studyTime, s.studyTime, activityLog),
      mastery: mergeMastery(l.mastery, s.mastery),
      burned: (typeof BurnedRegistry !== 'undefined') ? BurnedRegistry.mergeBurned(l.burned, s.burned) : (l.burned || s.burned || { v: 1, keys: [], ids: [] }),
      goals: mergeGoals(l.goals, s.goals, deletedGoals),
      deletedGoals,
      savedPhrases: mergeById(l.savedPhrases, s.savedPhrases, deletedSavedPhrases, 25),
      deletedSavedPhrases,
      savedListening: mergeById(l.savedListening, s.savedListening, deletedSavedListening, 10),
      deletedSavedListening,
      savedFlashcardSets: mergeById(l.savedFlashcardSets, s.savedFlashcardSets, deletedSavedFlashcardSets, 25),
      deletedSavedFlashcardSets,
      activeGoalId: l.activeGoalId || s.activeGoalId || null,
      notebook: mergeNotebook(l.notebook, s.notebook),
      activeSessions: mergeActiveSessions(l.activeSessions, s.activeSessions),
    };
  };
})();
