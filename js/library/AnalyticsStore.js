/* Grammar/vocabulary analytics from exam history — localStorage mastery profile (Phase 4) */
const AnalyticsStore = (() => {
  const KEY = 'lc_mastery';
  const MASTERY = Object.freeze({ weak: 70, solid: 85 });
  const DECAY_HALF_LIFE_DAYS = 30;
  // With 2, one unlucky answer moved a topic in or out of "Weak areas" after every exam.
  const DEFAULT_MIN_ATTEMPTS = 4;
  const MAX_PLAUSIBLE = 100000;

  function isCorruptStat(stat) {
    if (!stat || typeof stat !== 'object') return true;
    const total = Number(stat.total);
    const correct = Number(stat.correct);
    return (
      !Number.isFinite(total) ||
      total < 0 ||
      total > MAX_PLAUSIBLE ||
      !Number.isFinite(correct) ||
      correct < 0 ||
      correct > total
    );
  }

  function sanitizeStat(stat) {
    if (isCorruptStat(stat)) return { correct: 0, total: 0, streak: 0 };
    return {
      correct: Math.max(0, Math.min(Number(stat.correct) || 0, Number(stat.total) || 0)),
      total: Math.max(0, Math.min(Number(stat.total) || 0, MAX_PLAUSIBLE)),
      streak: Number.isFinite(stat.streak) ? Math.max(0, stat.streak) : 0,
    };
  }

  function sanitizeStatMap(map) {
    if (!map || typeof map !== 'object') return {};
    let dirty = false;
    Object.keys(map).forEach((tag) => {
      if (isCorruptStat(map[tag])) {
        dirty = true;
        map[tag] = sanitizeStat(map[tag]);
        if (!map[tag].total) delete map[tag];
      }
    });
    return dirty;
  }

  function sanitizeProfile(profile) {
    if (!profile || typeof profile !== 'object') return emptyProfile();
    let dirty = false;
    ['grammarTags', 'topicTags', 'modules'].forEach((field) => {
      if (!profile[field]) profile[field] = {};
      if (sanitizeStatMap(profile[field])) dirty = true;
    });
    // An exam adds each saved word once, so a count above examsTaken is the old sync doubling.
    const maxGap = Math.max(1, Number(profile.examsTaken) || 0);
    Object.keys(profile.vocabularyGaps || {}).forEach((word) => {
      if (profile.vocabularyGaps[word] > maxGap) {
        dirty = true;
        profile.vocabularyGaps[word] = maxGap;
      }
    });
    if (profile.itemStats && typeof profile.itemStats === 'object') {
      Object.keys(profile.itemStats).forEach((id) => {
        const stat = profile.itemStats[id];
        if (isCorruptStat(stat)) {
          dirty = true;
          profile.itemStats[id] = sanitizeStat(stat);
          if (!profile.itemStats[id].total) delete profile.itemStats[id];
        }
      });
    }
    if (!Number.isFinite(profile.examsTaken) || profile.examsTaken < 0 || profile.examsTaken > MAX_PLAUSIBLE) {
      profile.examsTaken = Math.max(0, Math.min(Number(profile.examsTaken) || 0, MAX_PLAUSIBLE));
      dirty = true;
    }
    return dirty ? profile : profile;
  }

  function sanitizeAllProfiles(data) {
    if (!data?.profiles) return false;
    let dirty = false;
    Object.keys(data.profiles).forEach((key) => {
      const before = JSON.stringify(data.profiles[key]);
      sanitizeProfile(data.profiles[key]);
      if (JSON.stringify(data.profiles[key]) !== before) dirty = true;
    });
    return dirty;
  }

  function runMasteryIntegrityFix() {
    try {
      localStorage.removeItem('lc_mastery_integrity_v1');
      const data = load();
      const dirty = sanitizeAllProfiles(data);
      if (dirty) save(data);
      try {
        localStorage.setItem('lc_mastery_integrity_v2', '1');
      } catch (_) {
        /* ignore */
      }
      return { fixed: dirty };
    } catch (_) {
      return { fixed: false };
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (sanitizeAllProfiles(data)) save(data);
        return data;
      }
    } catch (_) {
      /* ignore */
    }
    return { profiles: {} };
  }

  function save(data) {
    localStorage.setItem(KEY, JSON.stringify(data));
    if (typeof Auth !== 'undefined' && typeof Auth.pushSync === 'function') Auth.pushSync();
  }

  function profileKey(goal) {
    if (!goal) return 'global';
    // Stable per certification: recreating/deduping a goal must not orphan mastery.
    if (goal.subject && goal.level) return `${String(goal.subject).toLowerCase()}_${String(goal.level).toUpperCase()}`;
    return goal.id || 'global';
  }

  function emptyProfile() {
    return {
      grammarTags: {},
      topicTags: {},
      vocabularyGaps: {},
      modules: {},
      itemStats: {},
      productionGrammar: {},
      examsTaken: 0,
      lastUpdated: null,
    };
  }

  function getProfile(goal) {
    const data = load();
    const key = profileKey(goal);
    if (!data.profiles[key]) data.profiles[key] = emptyProfile();
    const legacyKey = goal?.id && goal.id !== key ? goal.id : null;
    if (legacyKey && data.profiles[legacyKey]) {
      const merged = mergeProfiles(
        { profiles: { [key]: data.profiles[key] } },
        { profiles: { [key]: data.profiles[legacyKey] } },
      );
      data.profiles[key] = merged.profiles[key];
      delete data.profiles[legacyKey];
      save(data);
    }
    sanitizeProfile(data.profiles[key]);
    return data.profiles[key];
  }

  function decayStat(stat, factor) {
    if (!stat || !stat.total) return;
    // Not rounded: rounding changed the accuracy of small counters, so the weak areas swapped
    // places without a single new answer (reviewer N74).
    const nextTotal = stat.total * factor;
    const nextCorrect = stat.correct * factor;
    if (nextTotal < 0.5) {
      stat.correct = 0;
      stat.total = 0;
      stat.streak = 0;
      return;
    }
    stat.total = nextTotal;
    stat.correct = Math.min(stat.total, Math.max(0, nextCorrect));
  }

  function decayMap(map, factor) {
    Object.values(map || {}).forEach((stat) => decayStat(stat, factor));
    Object.keys(map || {}).forEach((tag) => {
      if (!map[tag]?.total) delete map[tag];
    });
  }

  /** Half-life decay — older attempts weigh less without changing lc_mastery schema. */
  function applyTemporalDecay(profile, now = Date.now()) {
    if (!profile?.lastUpdated) return profile;
    const days = (now - profile.lastUpdated) / 86400000;
    if (days <= 0) return profile;
    const factor = 0.5 ** (days / DECAY_HALF_LIFE_DAYS);
    if (factor >= 0.999) return profile;
    decayMap(profile.grammarTags, factor);
    decayMap(profile.topicTags, factor);
    decayMap(profile.modules, factor);
    Object.entries(profile.vocabularyGaps || {}).forEach(([word, count]) => {
      const next = Math.round(count * factor);
      if (next <= 0) delete profile.vocabularyGaps[word];
      else profile.vocabularyGaps[word] = next;
    });
    return profile;
  }

  function bumpTag(map, tag, ok) {
    if (!tag) return;
    if (!map[tag]) map[tag] = { correct: 0, total: 0, streak: 0 };
    map[tag].total++;
    if (ok) {
      map[tag].correct++;
      map[tag].streak = (map[tag].streak || 0) + 1;
    } else {
      map[tag].streak = 0;
    }
  }

  function bumpModule(modules, mod, ok) {
    if (!mod) return;
    if (!modules[mod]) modules[mod] = { correct: 0, total: 0 };
    modules[mod].total++;
    if (ok) modules[mod].correct++;
  }

  function walkScorable(examData, fn) {
    if (!examData) return;
    if (typeof forEachGoetheQ === 'function') {
      forEachGoetheQ(examData, (mod, q) => fn(q, mod));
    }
    examData.horenParts?.forEach((p) => {
      p.segments?.forEach((seg, si) => {
        if (seg.question) fn({ ...seg, id: seg.id || `seg_${si}` }, 'horen');
      });
      p.noteFields?.forEach((f) => fn(f, 'note'));
    });
  }

  function scoreAnswer(q, user) {
    if (typeof goetheAnswersMatch === 'function') {
      return goetheAnswersMatch(user, q.correct ?? q.correctAnswer) ||
        (typeof acceptedAnswerMatch === 'function' && acceptedAnswerMatch(user, q));
    }
    return user === (q.correct ?? q.correctAnswer);
  }

  function normalizeItemId(q) {
    const id = q?.origin?.bankId || q?.bankId || q?.id;
    if (!id) return null;
    return String(id).replace(/^ql_/, '');
  }

  function bumpItem(items, itemId, ok, meta = {}) {
    if (!itemId) return;
    if (!items[itemId]) items[itemId] = { correct: 0, total: 0, module: meta.module || null, teil: meta.teil ?? null };
    items[itemId].total++;
    if (ok) items[itemId].correct++;
    if (meta.module) items[itemId].module = meta.module;
    if (meta.teil != null) items[itemId].teil = meta.teil;
  }

  function computeTagStats(examData, answers) {
    const grammarTags = {};
    const topicTags = {};
    const modules = {};
    const itemStats = {};
    if (!examData) return { grammarTags, topicTags, modules, itemStats };

    const scoreQ = (q, mod) => {
      const ak = mod.includes('_') ? mod : `${mod}_${q.id}`;
      const user = answers?.[ak] ?? answers?.[`${mod}_${q.id}`];
      const ok = scoreAnswer(q, user);
      // QA #84: a blank answer says nothing about a grammar point or topic; counting it as an
      // error listed "Konjunktiv 0% · weak" for questions the learner never answered.
      const answered = Array.isArray(user) ? user.length > 0 : user != null && String(user).trim() !== '';
      if (answered) {
        (q.grammarTags || []).forEach((t) => bumpTag(grammarTags, t, ok));
        (q.topicTags || []).forEach((t) => bumpTag(topicTags, t, ok));
      }
      const modKey = String(mod).split('_')[0];
      bumpModule(modules, modKey, ok);
      const itemId = normalizeItemId(q);
      bumpItem(itemStats, itemId, ok, { module: modKey, teil: q.teil });
    };

    walkScorable(examData, scoreQ);
    return { grammarTags, topicTags, modules, itemStats };
  }

  function mergeItemMaps(profileMap, delta) {
    Object.entries(delta || {}).forEach(([itemId, stat]) => {
      if (!profileMap[itemId]) profileMap[itemId] = { correct: 0, total: 0, module: stat.module || null, teil: stat.teil ?? null };
      profileMap[itemId].correct += stat.correct || 0;
      profileMap[itemId].total += stat.total || 0;
      if (stat.module) profileMap[itemId].module = stat.module;
      if (stat.teil != null) profileMap[itemId].teil = stat.teil;
    });
  }

  function mergeTagMaps(profileMap, delta) {
    Object.entries(delta).forEach(([tag, stat]) => {
      if (!profileMap[tag]) profileMap[tag] = { correct: 0, total: 0, streak: 0 };
      profileMap[tag].correct += stat.correct;
      profileMap[tag].total += stat.total;
      profileMap[tag].streak = stat.streak ?? profileMap[tag].streak;
    });
  }

  function mergeModuleMaps(profileMap, delta) {
    Object.entries(delta).forEach(([mod, stat]) => {
      if (!profileMap[mod]) profileMap[mod] = { correct: 0, total: 0 };
      // Writing/Speaking deltas can arrive without `correct` → NaN% on the dashboard.
      profileMap[mod].correct = (Number(profileMap[mod].correct) || 0) + (Number(stat?.correct) || 0);
      profileMap[mod].total = (Number(profileMap[mod].total) || 0) + (Number(stat?.total) || 0);
    });
  }

  function ingestProductionGrammar(profile, entry, goal) {
    if (!profile.productionGrammar) profile.productionGrammar = {};
    const lang = goal?.subject || entry?.lang || 'de';
    const level = goal?.level || entry?.level || 'B1';
    const addEval = (evals) => {
      (evals || []).forEach((ev) => {
        const errors =
          typeof GrammarCategories !== 'undefined' && GrammarCategories.normalizeGrammarErrors
            ? GrammarCategories.normalizeGrammarErrors(ev?.errors)
            : ev?.errors || [];
        errors.forEach((e) => {
          if (String(e?.type || '').toLowerCase() !== 'grammar') return;
          const cat =
            typeof GrammarCategories !== 'undefined'
              ? GrammarCategories.normalizeCategory(e.grammarCategory)
              : String(e.grammarCategory || 'other');
          if (!profile.productionGrammar[cat]) {
            profile.productionGrammar[cat] = { errors: 0, examples: [], lastDrillScore: null, lastDrillAt: 0 };
          }
          const bucket = profile.productionGrammar[cat];
          bucket.errors = (bucket.errors || 0) + 1;
          if (!Array.isArray(bucket.examples)) bucket.examples = [];
          if (bucket.examples.length < 4 && (e.original || e.correction)) {
            bucket.examples.push({
              original: String(e.original || '').trim(),
              correction: String(e.correction || '').trim(),
              explanation: String(e.explanation || '').trim(),
              at: Date.now(),
            });
          }
        });
        const summary =
          typeof GrammarCategories !== 'undefined'
            ? GrammarCategories.normalizeGrammarErrorSummary(ev?.grammarErrorSummary, ev?.errors)
            : [];
        summary.forEach((row) => {
          const cat =
            typeof GrammarCategories !== 'undefined'
              ? GrammarCategories.normalizeCategory(row.category)
              : 'other';
          if (!profile.productionGrammar[cat]) {
            profile.productionGrammar[cat] = { errors: 0, examples: [], lastDrillScore: null, lastDrillAt: 0 };
          }
        });
      });
    };
    addEval(entry?.writingEvals);
    addEval(entry?.speakingEvals);
    void lang;
    void level;
  }

  function recordGrammarDrillResult(goal, category, score) {
    if (!goal) return;
    const data = load();
    const key = profileKey(goal);
    const profile = data.profiles[key] || emptyProfile();
    applyTemporalDecay(profile);
    const cat =
      typeof GrammarCategories !== 'undefined'
        ? GrammarCategories.normalizeCategory(category)
        : String(category || 'other');
    if (!profile.productionGrammar) profile.productionGrammar = {};
    if (!profile.productionGrammar[cat]) {
      profile.productionGrammar[cat] = { errors: 0, examples: [], lastDrillScore: null, lastDrillAt: 0 };
    }
    const bucket = profile.productionGrammar[cat];
    bucket.lastDrillScore = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
    bucket.lastDrillAt = Date.now();
    const tag =
      typeof GrammarCategories !== 'undefined'
        ? GrammarCategories.categoryToGrammarTag(cat, goal.subject, goal.level)
        : `g-${goal.subject || 'de'}-${String(goal.level || 'b1').toLowerCase()}-${cat}`;
    if (!profile.grammarTags[tag]) profile.grammarTags[tag] = { correct: 0, total: 0, streak: 0 };
    profile.grammarTags[tag].total += 1;
    if (bucket.lastDrillScore >= 70) {
      profile.grammarTags[tag].correct += 1;
      profile.grammarTags[tag].streak = (profile.grammarTags[tag].streak || 0) + 1;
    } else profile.grammarTags[tag].streak = 0;
    profile.lastUpdated = Date.now();
    data.profiles[key] = profile;
    save(data);
  }

  function getProductionGrammarOverview(goal, limit = 6) {
    const p = getProfile(goal);
    const pg = p.productionGrammar || {};
    const labelFn =
      typeof GrammarCategories !== 'undefined' && GrammarCategories.categoryLabel
        ? GrammarCategories.categoryLabel
        : (c) => String(c);
    return Object.entries(pg)
      .map(([category, stat]) => {
        const errors = Math.max(0, Number(stat?.errors) || 0);
        const lastDrillScore = stat?.lastDrillScore != null ? Number(stat.lastDrillScore) : null;
        const weak = errors >= 2 && (lastDrillScore == null || lastDrillScore < 70);
        return {
          category,
          label: labelFn(category),
          errors,
          lastDrillScore,
          weak,
          examples: stat?.examples || [],
        };
      })
      .filter((r) => r.errors > 0)
      .sort((a, b) => b.errors - a.errors || (a.lastDrillScore ?? 0) - (b.lastDrillScore ?? 0))
      .slice(0, limit);
  }

  function recordWordResults(goal, detail) {
    if (!goal || !Array.isArray(detail)) return;
    const data = load();
    const key = profileKey(goal);
    const profile = data.profiles[key] || emptyProfile();
    applyTemporalDecay(profile);
    detail.forEach((d) => {
      if (d?.word) bumpTag(profile.grammarTags, 'vocab:' + d.word, !!d.correct);
    });
    profile.lastUpdated = Date.now();
    data.profiles[key] = profile;
    save(data);
  }

  function recordExamResult(goal, entry, examData, answers) {
    const data = load();
    const key = profileKey(goal);
    const profile = data.profiles[key] || emptyProfile();
    applyTemporalDecay(profile);
    const tagStats = computeTagStats(examData, answers);

    const prodGrammar =
      typeof GrammarCategories !== 'undefined' && GrammarCategories.collectProductionGrammar
        ? GrammarCategories.collectProductionGrammar(entry, goal?.subject || entry?.lang, goal?.level || entry?.level)
        : {};

    mergeTagMaps(profile.grammarTags, tagStats.grammarTags);
    if (Object.keys(prodGrammar).length) mergeTagMaps(profile.grammarTags, prodGrammar);
    mergeTagMaps(tagStats.grammarTags, prodGrammar);
    mergeTagMaps(profile.topicTags, tagStats.topicTags);
    mergeModuleMaps(profile.modules, tagStats.modules);
    mergeItemMaps(profile.itemStats, tagStats.itemStats);

    ingestProductionGrammar(profile, entry, goal);

    [...new Set(entry?.savedWords || [])].forEach((w) => {
      if (!profile.vocabularyGaps[w]) profile.vocabularyGaps[w] = 0;
      profile.vocabularyGaps[w]++;
    });

    profile.examsTaken++;
    profile.lastUpdated = Date.now();
    data.profiles[key] = profile;
    save(data);
    return tagStats;
  }

  function tagAccuracy(stat) {
    const total = Number(stat?.total) || 0;
    if (!total) return 100;
    const correct = Math.min(total, Math.max(0, Number(stat?.correct) || 0));
    return Math.round((correct / total) * 100);
  }

  function masteryLevel(stat, minAttempts = DEFAULT_MIN_ATTEMPTS) {
    if (!stat?.total || Math.round(stat.total) < minAttempts) return 'unknown';
    const acc = tagAccuracy(stat);
    if (acc < MASTERY.weak) return 'weak';
    if (acc < MASTERY.solid) return 'developing';
    return 'solid';
  }

  function confidenceFor(stat, minAttempts = DEFAULT_MIN_ATTEMPTS) {
    if (!stat?.total) return 'none';
    if (stat.total < minAttempts) return 'low';
    if (stat.total < minAttempts * 2) return 'medium';
    return 'high';
  }

  function rankedWeakTags(tagMap, limit = 3, minAttempts = DEFAULT_MIN_ATTEMPTS) {
    return Object.entries(tagMap || {})
      .filter(([, s]) => Math.round(s.total) >= minAttempts)
      .map(([tag, s]) => ({
        tag,
        accuracy: tagAccuracy(s),
        total: Math.max(1, Math.round(s.total)),
        mastery: masteryLevel(s, minAttempts),
        confidence: confidenceFor(s, minAttempts),
      }))
      .filter((x) => x.accuracy < MASTERY.weak)
      .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total || String(a.tag).localeCompare(String(b.tag)))
      .slice(0, limit);
  }

  function rankedTagsByMastery(tagMap, limit = 5, minAttempts = DEFAULT_MIN_ATTEMPTS) {
    return Object.entries(tagMap || {})
      .filter(([, s]) => s.total > 0)
      .map(([tag, s]) => ({
        tag,
        accuracy: tagAccuracy(s),
        total: Math.max(1, Math.round(s.total)),
        mastery: masteryLevel(s, minAttempts),
        confidence: confidenceFor(s, minAttempts),
      }))
      .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total || String(a.tag).localeCompare(String(b.tag)))
      .slice(0, limit);
  }

  function getWeakGrammarTags(goal, limit = 3) {
    return rankedWeakTags(getProfile(goal).grammarTags, limit).map((x) => x.tag);
  }

  function getWeakTopicTags(goal, limit = 3) {
    return rankedWeakTags(getProfile(goal).topicTags, limit).map((x) => x.tag);
  }

  function getWeakModules(goal, limit = 3) {
    const profile = getProfile(goal);
    return Object.entries(profile.modules || {})
      .filter(([, s]) => s.total >= DEFAULT_MIN_ATTEMPTS)
      .map(([mod, s]) => ({
        module: mod,
        accuracy: tagAccuracy(s),
        total: Math.max(1, Math.round(s.total)),
        mastery: masteryLevel(s),
        confidence: confidenceFor(s),
      }))
      .filter((x) => x.accuracy < MASTERY.weak)
      .sort((a, b) => a.accuracy - b.accuracy)
      .slice(0, limit);
  }

  function getModulePerformance(goal) {
    const profile = getProfile(goal);
    return Object.entries(profile.modules || {})
      .filter(([, s]) => Number(s?.total) > 0 && Number.isFinite(Number(s?.correct)))
      .map(([mod, s]) => ({
        module: mod,
        accuracy: tagAccuracy(s),
        total: Math.max(1, Math.round(s.total)),
        mastery: masteryLevel(s),
        confidence: confidenceFor(s),
      }))
      .sort((a, b) => a.accuracy - b.accuracy);
  }

  function getVocabularyGaps(goal, limit = 10) {
    const profile = getProfile(goal);
    return Object.entries(profile.vocabularyGaps || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([word, count]) => ({ word, count }));
  }

  function getMasterySummary(goal, opts = {}) {
    const minAttempts = opts.minAttempts ?? DEFAULT_MIN_ATTEMPTS;
    const p = getProfile(goal);
    const weakGrammar = rankedWeakTags(p.grammarTags, 5, minAttempts);
    const weakTopics = rankedWeakTags(p.topicTags, 5, minAttempts);
    const grammarOverview = rankedTagsByMastery(p.grammarTags, 8, minAttempts);
    const productionGrammar =
      typeof getProductionGrammarOverview === 'function' ? getProductionGrammarOverview(goal, 6) : [];
    return {
      examsTaken: p.examsTaken,
      lastUpdated: p.lastUpdated,
      minAttempts,
      weakGrammar,
      weakTopics,
      weakModules: getWeakModules(goal, 5),
      grammarOverview,
      productionGrammar,
      modulePerformance: getModulePerformance(goal),
      vocabularyGaps: getVocabularyGaps(goal, 5),
      hasData: p.examsTaken > 0,
    };
  }

  function exportSnapshot() {
    return load();
  }

  function replaceSnapshot(snapshot) {
    const data = snapshot && typeof snapshot === 'object' ? snapshot : { profiles: {} };
    if (!data.profiles || typeof data.profiles !== 'object') data.profiles = {};
    sanitizeAllProfiles(data);
    save(data);
    return data;
  }

  function mergeProfiles(local, server) {
    const out = { profiles: {} };
    const keys = new Set([
      ...Object.keys(local?.profiles || {}),
      ...Object.keys(server?.profiles || {}),
    ]);
    keys.forEach((key) => {
      const a = local?.profiles?.[key];
      const b = server?.profiles?.[key];
      if (!a && !b) return;
      if (!a) {
        out.profiles[key] = JSON.parse(JSON.stringify(b));
        return;
      }
      if (!b) {
        out.profiles[key] = JSON.parse(JSON.stringify(a));
        return;
      }
      const merged = emptyProfile();
      merged.productionGrammar = JSON.parse(JSON.stringify(
        ((a.lastUpdated || 0) >= (b.lastUpdated || 0) ? a : b).productionGrammar || a.productionGrammar || b.productionGrammar || {},
      ));
      merged.examsTaken = Math.max(a.examsTaken || 0, b.examsTaken || 0);
      merged.lastUpdated = Math.max(a.lastUpdated || 0, b.lastUpdated || 0);
      // QA #94: both copies already contain the same attempts (each sync uploads the totals), so
      // adding them doubled every counter on every sync ("1,280 q"). Keep the fuller copy.
      // Unless one copy is newer and knows at least as many exams: then its lower totals are the
      // age decay, and the "fuller" copy would bring the old weak areas back.
      const newer = (a.lastUpdated || 0) === (b.lastUpdated || 0) || (a.examsTaken || 0) === 0
        ? null
        : (a.lastUpdated || 0) > (b.lastUpdated || 0) ? ((a.examsTaken || 0) > (b.examsTaken || 0) ? 'l' : null) : ((b.examsTaken || 0) > (a.examsTaken || 0) ? 'r' : null);
      const fuller = (l, r) => (newer ? (newer === 'l' ? l : r) : (r.total || 0) > (l.total || 0) ? r : l);
      const mergeTags = (target, left, right) => {
        const tags = new Set([...Object.keys(left || {}), ...Object.keys(right || {})]);
        tags.forEach((tag) => {
          const l = left?.[tag];
          const r = right?.[tag];
          if (!l && r) target[tag] = { ...r };
          else if (l && !r) target[tag] = { ...l };
          else {
            target[tag] = {
              correct: fuller(l, r).correct || 0,
              total: fuller(l, r).total || 0,
              streak: Math.max(l.streak || 0, r.streak || 0),
            };
          }
        });
      };
      mergeTags(merged.grammarTags, a.grammarTags, b.grammarTags);
      mergeTags(merged.topicTags, a.topicTags, b.topicTags);
      mergeTags(merged.modules, a.modules, b.modules);
      const mergeItems = (target, left, right) => {
        const ids = new Set([...Object.keys(left || {}), ...Object.keys(right || {})]);
        ids.forEach((id) => {
          const l = left?.[id];
          const r = right?.[id];
          if (!l && r) target[id] = { ...r };
          else if (l && !r) target[id] = { ...l };
          else {
            target[id] = {
              correct: fuller(l, r).correct || 0,
              total: fuller(l, r).total || 0,
              module: r.module || l.module || null,
              teil: r.teil ?? l.teil ?? null,
            };
          }
        });
      };
      mergeItems(merged.itemStats, a.itemStats, b.itemStats);
      const gaps = new Set([
        ...Object.keys(a.vocabularyGaps || {}),
        ...Object.keys(b.vocabularyGaps || {}),
      ]);
      gaps.forEach((word) => {
        // Both copies hold the same exams: adding them doubled the count on every sync (1 → 512 in nine).
        merged.vocabularyGaps[word] = Math.max(a.vocabularyGaps?.[word] || 0, b.vocabularyGaps?.[word] || 0);
      });
      out.profiles[key] = merged;
    });
    return out;
  }

  return {
    KEY,
    load,
    getProfile,
    computeTagStats,
    recordExamResult,
    recordWordResults,
    recordGrammarDrillResult,
    getProductionGrammarOverview,
    getWeakGrammarTags,
    getWeakTopicTags,
    getWeakModules,
    getModulePerformance,
    getVocabularyGaps,
    getMasterySummary,
    exportSnapshot,
    replaceSnapshot,
    mergeProfiles,
    applyTemporalDecay,
    runMasteryIntegrityFix,
    sanitizeStat,
    MAX_PLAUSIBLE,
    tagAccuracy,
    masteryLevel,
    confidenceFor,
    MASTERY,
    DECAY_HALF_LIFE_DAYS,
    DEFAULT_MIN_ATTEMPTS,
  };
})();

if (typeof window !== 'undefined') window.AnalyticsStore = AnalyticsStore;
if (typeof module !== 'undefined') module.exports = AnalyticsStore;
