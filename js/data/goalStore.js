/**
 * Exam goals — single source of truth (lc_goals + lc_active_goal).
 * Legacy lc_goal is read-only for one-time migration; writes go through applyContext().
 */
function isDue(fc) {
  return fc.nextReview && Date.now() >= fc.nextReview;
}

function normalizeGoalLevel(level) {
  return level ? String(level).toUpperCase() : '';
}

/** Resolved study level for a flashcard (sourceLevel → sourceExam.level → profileId). */
function fcSourceLevel(fc) {
  if (!fc || typeof fc !== 'object') return '';
  if (fc.sourceLevel) return normalizeGoalLevel(fc.sourceLevel);
  if (fc.sourceExam?.level) return normalizeGoalLevel(fc.sourceExam.level);
  if (fc.profileId) {
    const i = String(fc.profileId).indexOf('_');
    if (i > 0) return normalizeGoalLevel(fc.profileId.slice(i + 1));
  }
  return '';
}

function fcMatchesGoal(fc, goal) {
  if (!fc || !goal) return false;
  if (fc.sourceLang !== goal.subject) return false;
  const lvl = fcSourceLevel(fc);
  if (!lvl) return false;
  return lvl === normalizeGoalLevel(goal.level);
}

const GoalStore = (() => {
  const GOALS_KEY = 'lc_goals';
  const ACTIVE_KEY = 'lc_active_goal';
  const LEGACY_KEY = 'lc_goal';

  // NOTE: `S` is declared with `const` in the inline script (global lexical binding,
  // NOT window.S). Guard with typeof, never window.S.
  function hasState() {
    return typeof S !== 'undefined' && !!S;
  }

  function goals() {
    return hasState() ? S.goals || [] : [];
  }

  function applyContext(goal) {
    if (!goal || !hasState()) return;
    S.activeGoalId = goal.id;
    S.subject = goal.subject;
    S.level = goal.level;
    if (typeof ExamProfile !== 'undefined') ExamProfile.createProfile(goal.subject, goal.level);
    try {
      localStorage.setItem(LEGACY_KEY, JSON.stringify({ subject: goal.subject, level: goal.level }));
    } catch (_) {}
  }

  function clearContext() {
    if (!hasState()) return;
    S.activeGoalId = null;
    S.subject = null;
    S.level = null;
  }

  function save() {
    if (!hasState()) return;
    localStorage.setItem(GOALS_KEY, JSON.stringify(S.goals));
    try { localStorage.setItem('lc_goals_del', JSON.stringify(S.deletedGoals || [])); } catch (_) {}
    if (S.activeGoalId) localStorage.setItem(ACTIVE_KEY, S.activeGoalId);
    else localStorage.removeItem(ACTIVE_KEY);
    if (typeof Auth !== 'undefined' && typeof Auth.pushSync === 'function') Auth.pushSync();
  }

  function getActive() {
    if (!hasState() || !S.activeGoalId) return null;
    return S.goals.find((g) => g.id === S.activeGoalId) || null;
  }

  function setActive(id) {
    const goal = S.goals.find((g) => g.id === id);
    if (!goal) return null;
    applyContext(goal);
    save();
    return goal;
  }

  function migrateFromLegacy() {
    if (!hasState() || S.goals.length) return false;
    try {
      const raw = localStorage.getItem(LEGACY_KEY);
      if (!raw) return false;
      const o = JSON.parse(raw);
      if (!o.subject || !o.level) return false;
      const goal = {
        id: 'goal_' + Date.now().toString(36),
        subject: o.subject,
        level: o.level,
        examDate: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      S.goals.push(goal);
      S.activeGoalId = goal.id;
      return true;
    } catch (_) {
      return false;
    }
  }

  function dedupeGoals(){
    if(!Array.isArray(S.goals))return;
    const beta=typeof LcAiMode!=='undefined'&&!LcAiMode.aiLive();
    const by=new Map();
    for(const g of S.goals){if(!g)continue;const level=normalizeGoalLevel(g.level);if(beta&&level!=='B1')continue;const k=String(g.subject||'').toLowerCase()+':'+level;const old=by.get(k);if(!old){by.set(k,g);continue;}const future=(x)=>x.examDate&&new Date(x.examDate+'T00:00:00')>=new Date(new Date().toDateString());const keep=future(g)&&!future(old)?g:old;keep.examDate=future(keep)?keep.examDate:(future(g)?g.examDate:future(old)?old.examDate:null);if(S.activeGoalId===g.id||S.activeGoalId===old.id)S.activeGoalId=keep.id;by.set(k,keep);}
    const next=[...by.values()];if(next.length!==S.goals.length){S.goals=next;save();}
  }
  function afterLoad() {
    if (!hasState()) return;
    dedupeGoals();
    ensureSlugs();
    const active = getActive();
    if (active) {
      applyContext(active);
      return;
    }
    if (S.goals.length === 1) {
      applyContext(S.goals[0]);
      return;
    }
    if (typeof ExamProfile !== 'undefined') {
      const ap = ExamProfile.getActive();
      if (ap) {
        S.subject = ap.subject;
        S.level = ap.level;
      }
    }
  }

  function prepContext(goal) {
    if (!goal) return;
    applyContext(goal);
    save();
  }

  function ensureSlugs() {
    if (!Array.isArray(S.goals)) return;
    const used = new Set();
    let changed = false;
    S.goals.forEach((g) => {
      if (!g || typeof g !== 'object') return;
      const base = provSlug(g.subject) + '-' + String(g.level || 'b1').toLowerCase();
      let slug = base;
      let n = 2;
      while (used.has(slug)) {
        slug = base + '-' + n++;
        changed = true;
      }
      if (g.slug !== slug) {
        g.slug = slug;
        changed = true;
      }
      used.add(slug);
    });
    if (changed) save();
  }

  function slug(goal) {
    return goal?.slug || (goal ? provSlug(goal.subject) + '-' + String(goal.level).toLowerCase() : '');
  }

  function findBySlug(s) {
    if (!s) return null;
    return S.goals.find((g) => slug(g) === s) || null;
  }

  function label(goal) {
    if (typeof ExamProfile !== 'undefined') return ExamProfile.certLabel(goal.subject, goal.level);
    return certLbl(goal.subject, goal.level);
  }

  function deckFor(goal) {
    const deck = (S.flashcards || []).filter((f) => fcMatchesGoal(f, goal));
    // One view for badge, hub, filters and review tray: legacy URL-gloss
    // cards hidden and duplicate identities collapsed, stored data intact.
    return typeof VocabQuality !== 'undefined' && VocabQuality.displayableCards
      ? VocabQuality.displayableCards(deck)
      : deck;
  }

  function dueFor(goal) {
    return deckFor(goal).filter(isDue);
  }

  function historyFor(goal) {
    return (S.history || []).filter((h) => h.lang === goal.subject && h.level === goal.level);
  }

  function examHistoryFor(goal) {
    const MG = typeof ModuleGrading !== 'undefined' ? ModuleGrading : null;
    return historyFor(goal).filter((h) =>
      MG ? MG.isExamResultHistoryEntry(h) : h.source !== 'part' && Number.isFinite(Number(h.score)),
    );
  }

  function readinessPct(goal) {
    const hist = examHistoryFor(goal);
    if (!hist.length) return 0;
    const MG = typeof ModuleGrading !== 'undefined' ? ModuleGrading : null;
    // Latest five by date, whatever order the sync left them in (QA #82).
    const timeOf = (h) => {
      const t = typeof historyEntryTime === 'function' ? historyEntryTime(h) : Date.parse(h?.date || '');
      return Number.isFinite(t) ? t : 0;
    };
    const recent = hist.slice().sort((a, b) => timeOf(b) - timeOf(a)).slice(0, 5);
    const scores = recent
      .map((h) => (MG ? MG.resolveHistoryScore(h) : Number(h.score)))
      .filter((n) => Number.isFinite(n));
    if (!scores.length) return 0;
    const avg = scores.reduce((s, n) => s + n, 0) / scores.length;
    const mastered = deckFor(goal).filter((f) => f.interval && f.interval > 7).length;
    const bonus = Math.min(15, mastered * 2);
    return Math.min(100, Math.round(avg * 0.85 + bonus));
  }

  function weakAreas(goal) {
    if (typeof AnalyticsStore !== 'undefined') {
      const summary = AnalyticsStore.getMasterySummary(goal);
      const grammar = summary.weakGrammar.map((x) => x.tag);
      if (grammar.length) return grammar;
      const topics = summary.weakTopics.map((x) => x.tag);
      if (topics.length) return topics;
    }
    const MG = typeof ModuleGrading !== 'undefined' ? ModuleGrading : null;
    const topicScores = {};
    examHistoryFor(goal).forEach((h) => {
      if (h.tagStats?.grammarTags) {
        Object.entries(h.tagStats.grammarTags).forEach(([tag, s]) => {
          if (s.total >= 1) (topicScores[tag] = topicScores[tag] || []).push(Math.round((s.correct / s.total) * 100));
        });
        return;
      }
      if (!h.topic) return;
      const sc = MG ? MG.resolveHistoryScore(h) : Number(h.score);
      if (!Number.isFinite(sc)) return;
      (topicScores[h.topic] = topicScores[h.topic] || []).push(sc);
    });
    const weak = Object.entries(topicScores)
      .map(([topic, scores]) => ({ topic, avg: scores.reduce((a, b) => a + b, 0) / scores.length }))
      .filter((x) => x.avg < 70)
      .sort((a, b) => a.avg - b.avg)
      .slice(0, 3)
      .map((x) => x.topic);
    if (weak.length) return weak;
    const dueWords = dueFor(goal).slice(0, 3).map((f) => f.word);
    if (dueWords.length) return dueWords;
    return [];
  }

  const SEEN_EXAMS_K = 3;

  function seenQuestionIds(goal) {
    if (!goal) return new Set();
    return new Set((goal.seenExams || []).flatMap((e) => e.questionIds || []));
  }

  function recordSeenQuestions(goal, questionIds) {
    if (!hasState() || !goal) return;
    const g = S.goals.find((x) => x.id === goal.id) || goal;
    const ids = [...new Set((questionIds || []).filter(Boolean))];
    if (!ids.length) return;
    const exams = [{ at: Date.now(), questionIds: ids }, ...(g.seenExams || [])];
    g.seenExams = exams.slice(0, SEEN_EXAMS_K);
    save();
  }

  function updateWorkspaceUrl(goal, opts) {
    try {
      if (goal) history.replaceState(null, '', '#/goal/' + slug(goal) + '/exams');
      else history.replaceState(null, '', '#/');
    } catch (_) {}
  }

  function masterySummary(goal) {
    if (typeof AnalyticsStore === 'undefined' || !goal) return null;
    return AnalyticsStore.getMasterySummary(goal);
  }

  return {
    applyContext,
    clearContext,
    save,
    getActive,
    setActive,
    migrateFromLegacy,
    afterLoad,
    prepContext,
    ensureSlugs,
    slug,
    findBySlug,
    label,
    deckFor,
    dueFor,
    historyFor,
    examHistoryFor,
    readinessPct,
    weakAreas,
    masterySummary,
    seenQuestionIds,
    recordSeenQuestions,
    updateWorkspaceUrl,
  };
})();

function syncGoalToProfile(goal) {
  GoalStore.applyContext(goal);
}
function saveGoals() {
  GoalStore.save();
}
function getActiveGoal() {
  return GoalStore.getActive();
}

/**
 * Repara flashcards sin sourceLevel. Idempotente y SIN flag que pueda "mentir":
 * recorre siempre; si no hay nada que reparar, no hace nada.
 * Llamar (a) al arrancar tras cargar S.flashcards y (b) después de cada pullSync.
 */
function fixFlashcardLevels() {
  try { localStorage.removeItem('lc_fc_levelfix_v1'); } catch (_) {}

  if (typeof S === 'undefined' || !Array.isArray(S.flashcards) || !S.flashcards.length) return false;

  const norm = (l) => (l ? String(l).toUpperCase() : '');
  const DEFAULT_LEVEL = 'B1';

  let changed = 0;
  for (const f of S.flashcards) {
    if (f.sourceLevel) continue;

    const lang = f.sourceLang || f.lang;
    const goals = (Array.isArray(S.goals) ? S.goals : [])
      .filter((g) => g.subject === lang);
    const active = typeof getActiveGoal === 'function' ? getActiveGoal() : null;

    let lvl =
      norm(f.sourceExam && f.sourceExam.level) ||
      (goals.length === 1 ? norm(goals[0].level) : '') ||
      (active && active.subject === lang ? norm(active.level) : '') ||
      DEFAULT_LEVEL;

    f.sourceLevel = lvl;
    if (!f.sourceLang && f.lang) f.sourceLang = f.lang;
    changed++;
  }

  if (changed > 0) {
    if (typeof saveFC === 'function') saveFC();
    const log = typeof lcDebug !== 'undefined' ? lcDebug : (typeof debugLog !== 'undefined' ? debugLog : null);
    if (log && typeof log.warn === 'function') {
      log.warn(`[fc] level-fix: reparadas ${changed} flashcards`);
    }
  }
  return changed > 0;
}

function prepGoalContext(goal) {
  GoalStore.prepContext(goal);
}
function ensureGoalSlugs() {
  GoalStore.ensureSlugs();
}
function findGoalBySlug(slug) {
  return GoalStore.findBySlug(slug);
}
function updateWorkspaceUrl(goal, opts) {
  if (typeof window.LcRouter !== 'undefined' && typeof window.routerNavigate === 'function') {
    const tab = typeof normalizeWsTab === 'function' ? normalizeWsTab(S?.wsTab || 'exams') : 'exams';
    const seg = tab === 'vocabulary' ? 'vocab' : tab === 'progress' ? 'progress' : 'exams';
    if (goal) {
      window.routerNavigate(window.LcRouter.goalPath(goal, seg), {
        label: seg === 'progress' ? 'Progress' : seg === 'vocab' ? 'Vocabulary' : 'Exams',
        replace: opts?.replace !== false,
      });
    } else {
      window.routerNavigate('#/', { replace: true, label: 'Dashboard' });
    }
    return;
  }
  GoalStore.updateWorkspaceUrl(goal, opts);
}
function goalLabel(goal) {
  return GoalStore.label(goal);
}
function deckForGoal(goal) {
  return GoalStore.deckFor(goal);
}
function dueForGoal(goal) {
  return GoalStore.dueFor(goal);
}
function historyForGoal(goal) {
  return GoalStore.historyFor(goal);
}
function examHistoryForGoal(goal) {
  return GoalStore.examHistoryFor(goal);
}
function getReadinessPctForGoal(goal) {
  return GoalStore.readinessPct(goal);
}
function getWeakAreasForGoal(goal) {
  return GoalStore.weakAreas(goal);
}
function getMasterySummaryForGoal(goal) {
  return GoalStore.masterySummary(goal);
}

const _goalWizard = { subject: 'de', level: 'B1', examDate: '' };
let _showGoalWizard = false;
let _editingGoalId = null;

function daysUntilExam(examDate) {
  if (!examDate) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exam = new Date(examDate + 'T00:00:00');
  return Math.ceil((exam - today) / 86400000);
}

function findOrCreateGoal(subject, level) {
  ensureGoalSlugs();
  const lvl = String(level || '').toUpperCase();
  if (typeof LevelAvailability !== 'undefined' && !LevelAvailability.isLevelSelectable(subject, lvl)) {
    const fallback = LevelAvailability.firstSelectableLevel(subject);
    if (!fallback || fallback === lvl) return null;
    return findOrCreateGoal(subject, fallback);
  }
  let goal = S.goals.find((g) => g.subject === subject && g.level === lvl);
  if (goal) {
    GoalStore.setActive(goal.id);
    return goal;
  }
  goal = {
    id: 'goal_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
    subject,
    level: lvl,
    examDate: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  S.goals.push(goal);
  GoalStore.applyContext(goal);
  ensureGoalSlugs();
  if (typeof syncDashboardGoalOrder === 'function') syncDashboardGoalOrder();
  saveGoals();
  return goal;
}

function createGoal({ subject, level, examDate }) {
  if (typeof LevelAvailability !== 'undefined' && !LevelAvailability.isLevelSelectable(subject, level)) {
    if (typeof openLevelSoonNotify === 'function') openLevelSoonNotify(subject, level);
    else if (typeof lcToast === 'function') lcToast('This level is not available yet.', 'warn');
    return null;
  }
  if (S.goals.some((g) => g.subject === subject && g.level === level)) {
    lcToast('You already have a goal for ' + goalLabel({ subject, level }) + '.', 'warn');
    return null;
  }
  const goal = {
    id: 'goal_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
    subject,
    level,
    examDate: examDate || null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  S.goals.push(goal);
  GoalStore.applyContext(goal);
  ensureGoalSlugs();
  if (typeof syncDashboardGoalOrder === 'function') syncDashboardGoalOrder();
  saveGoals();
  _showGoalWizard = false;
  _editingGoalId = null;
  lcToast('Exam goal created: ' + goalLabel(goal), 'success');
  goHome();
  return goal;
}

function updateGoal(id, { subject, level, examDate }) {
  const goal = S.goals.find((g) => g.id === id);
  if (!goal) return null;
  if (typeof LevelAvailability !== 'undefined' && !LevelAvailability.isLevelSelectable(subject, level)) {
    if (typeof openLevelSoonNotify === 'function') openLevelSoonNotify(subject, level);
    else if (typeof lcToast === 'function') lcToast('This level is not available yet.', 'warn');
    return null;
  }
  if (S.goals.some((g) => g.id !== id && g.subject === subject && g.level === level)) {
    lcToast('You already have a goal for ' + goalLabel({ subject, level }) + '.', 'warn');
    return null;
  }
  goal.subject = subject;
  goal.level = level;
  goal.examDate = examDate || null;
  goal.updatedAt = Date.now();
  ensureGoalSlugs();
  if (S.activeGoalId === id) GoalStore.applyContext(goal);
  saveGoals();
  _showGoalWizard = false;
  _editingGoalId = null;
  renderHomeScreen();
  renderProfileBar();
  lcToast('Exam goal updated: ' + goalLabel(goal), 'success');
  return goal;
}

function deleteGoal(id) {
  const i = S.goals.findIndex((g) => g.id === id);
  if (i < 0) return;
  if ((typeof getSessionForGoal === 'function' && getSessionForGoal(id)) || S.activeSession?.goalId === id) clearActiveSession(id);
  if (S._officialInProgress?.goalId === id) S._officialInProgress = null;
  S.goals.splice(i, 1);
  if (!Array.isArray(S.deletedGoals)) S.deletedGoals = [];
  S.deletedGoals.push({ id: String(id), deletedAt: Date.now() });
  if (typeof syncDashboardGoalOrder === 'function') syncDashboardGoalOrder();
  if (S.activeGoalId === id) {
    if (S.goals[0]) GoalStore.applyContext(S.goals[0]);
    else GoalStore.clearContext();
  }
  saveGoals();
  updateWorkspaceUrl(null);
  goHome();
}

function confirmDeleteGoal(id) {
  const goal = S.goals.find((g) => g.id === id);
  if (!goal) return;
  if (!confirm('Remove ' + goalLabel(goal) + ' from your goals? Your saved vocabulary and exam history stay in your account.')) return;
  deleteGoal(id);
  lcToast('Goal removed', 'success');
}

function editGoal(id) {
  const goal = S.goals.find((g) => g.id === id);
  if (!goal) return;
  _editingGoalId = id;
  _goalWizard.subject = goal.subject;
  _goalWizard.level = goal.level;
  _goalWizard.examDate = goal.examDate || '';
  _showGoalWizard = true;
  renderHomeScreen();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openGoal(id) {
  const goal = GoalStore.setActive(id);
  if (!goal) return;
  openGoalWorkspace(id, 'exams');
}
