/**
 * Study activity log + time aggregates (lc_activity, lc_time).
 * Additive tracking — does not modify flashcards/history/savedExams merge.
 */
(function () {
  function localDayKey(d) {
    const dt = new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function dayKey(d) {
    return localDayKey(d);
  }

  function monthKey(d) {
    return new Date(d).toISOString().slice(0, 7);
  }

  let _session = null;

  function defaultStudyTime() {
    const mk = monthKey(Date.now());
    return { streak: 0, lastActiveDay: '', monthKey: mk, monthSec: 0, totalSec: 0, byDay: {} };
  }

  function normalizeStudyTime(raw) {
    const t = raw && typeof raw === 'object' ? raw : {};
    const mk = monthKey(Date.now());
    const byDay = t.byDay && typeof t.byDay === 'object' ? { ...t.byDay } : {};
    const keys = Object.keys(byDay).sort();
    while (keys.length > 120) delete byDay[keys.shift()];
    let monthSec = Number(t.monthSec) || 0;
    if (t.monthKey !== mk) monthSec = 0;
    return {
      streak: Math.max(0, Number(t.streak) || 0),
      lastActiveDay: String(t.lastActiveDay || ''),
      monthKey: mk,
      monthSec,
      totalSec: Math.max(0, Number(t.totalSec) || 0),
      byDay,
    };
  }

  function recalcStreak(byDay, activeDays, today) {
    let streak = 0;
    const d = new Date((today || localDayKey(Date.now())) + 'T12:00:00');
    for (let i = 0; i < 400; i++) {
      const k = localDayKey(d);
      const hasActivity =
        (activeDays && activeDays.has(k)) || (byDay[k] || 0) >= 30;
      if (hasActivity) streak++;
      else break;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  function activeDaysFromLog(activityLog) {
    const days = new Set();
    (activityLog || []).forEach((a) => {
      if (!a) return;
      const day = a.day || localDayKey(Number(a.ts) || Date.now());
      const sec = Number(a.sec) || 0;
      if (sec >= 30 || a.type === 'exam' || a.type === 'quick' || a.type === 'vocab_quiz') {
        days.add(day);
      }
    });
    return days;
  }

  function computeStudyTime(activityLog) {
    const byDay = {};
    (activityLog || []).forEach((a) => {
      const sec = Number(a.sec) || 0;
      if (sec < 30 || !a.day) return;
      byDay[a.day] = (byDay[a.day] || 0) + sec;
    });
    const today = localDayKey(Date.now());
    const mk = monthKey(Date.now());
    let monthSec = 0;
    let totalSec = 0;
    Object.entries(byDay).forEach(([day, sec]) => {
      totalSec += sec;
      if (day.startsWith(mk)) monthSec += sec;
    });
    const activeDays = activeDaysFromLog(activityLog);
    return {
      streak: recalcStreak(byDay, activeDays, today),
      lastActiveDay: today,
      monthKey: mk,
      monthSec,
      totalSec,
      byDay,
    };
  }

  function normalizeActivityEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const ts = Number(entry.ts) || Date.now();
    const day = entry.day || localDayKey(ts);
    return {
      id: String(entry.id || 'act_' + ts),
      ts,
      day,
      type: String(entry.type || 'study').slice(0, 24),
      goalId: entry.goalId ? String(entry.goalId) : null,
      lang: entry.lang ? String(entry.lang).slice(0, 4).toLowerCase() : null,
      level: entry.level ? String(entry.level).slice(0, 4).toUpperCase() : null,
      label: String(entry.label || 'Study session').slice(0, 140),
      score: entry.score != null && !Number.isNaN(Number(entry.score)) ? Number(entry.score) : null,
      sec: Math.max(0, Math.round(Number(entry.sec) || 0)),
    };
  }

  function appendActivity(activityLog, entry) {
    const e = normalizeActivityEntry(entry);
    if (!e) return activityLog || [];
    const log = Array.isArray(activityLog) ? [...activityLog] : [];
    if (log.some((x) => x.id === e.id)) return log;
    log.unshift(e);
    return log.slice(0, 100);
  }

  function beginSession(type, goalId, label, key, resumedSec) {
    // QA #73: returning to a paused exam resumes it instead of logging a second
    // "Official exam · 1m" entry without a score.
    if (_session && _session.paused && _session.type === (type || 'study') && _session.goalId === (goalId || null) && key != null && _session.key === key) {
      _session.paused = false;
      _session.startedAt = Date.now();
      return null;
    }
    const prev = _session ? flushSession() : null;
    _session = {
      type: type || 'study',
      goalId: goalId || null,
      label: label || 'Study session',
      startedAt: Date.now(),
      accSec: Math.max(0, Number(resumedSec) || 0),
      key: key != null ? key : null,
    };
    return prev;
  }

  /** Stop the clock without closing the session (leaving the exam screen, or the
   *  loading screen while the exam is graded); results then flush it with the score. */
  function pauseSession() {
    if (!_session || _session.paused) return;
    _session.accSec = (_session.accSec || 0) + Math.max(0, (Date.now() - _session.startedAt) / 1000);
    _session.paused = true;
    _session.startedAt = null;
  }

  /** Seconds so far, kept with the saved exam so a reload does not lose them ("55 s" for a full exam). */
  function elapsedSec() {
    if (!_session) return 0;
    const live = _session.paused || !_session.startedAt ? 0 : (Date.now() - _session.startedAt) / 1000;
    return Math.round((_session.accSec || 0) + live);
  }

  function openSessionType() {
    return _session ? _session.type : null;
  }

  function flushSession(extra) {
    if (!_session) return null;
    const live = _session.paused || !_session.startedAt ? 0 : (Date.now() - _session.startedAt) / 1000;
    const sec = Math.round((_session.accSec || 0) + live);
    const meta = {
      type: _session.type,
      goalId: _session.goalId,
      label: _session.label,
      sec,
      ...(extra && typeof extra === 'object' ? extra : {}),
    };
    _session = null;
    return meta;
  }

  function hasOpenSession() {
    return !!_session;
  }

  function recordSession(state, meta) {
    const sec = Math.max(0, Math.round(Number(meta?.sec) || 0));
    // A graded exam always counts as activity, however short it was.
    if (sec < 30 && meta?.score == null) return state;
    const activityLog = appendActivity(state.activityLog, {
      id: meta.id || 'act_' + Date.now(),
      ts: Date.now(),
      type: meta.type,
      goalId: meta.goalId,
      lang: meta.lang,
      level: meta.level,
      label: meta.label,
      score: meta.score,
      sec,
    });
    const studyTime = computeStudyTime(activityLog);
    return { activityLog, studyTime };
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s ? s + 's' : '0m';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    const rm = m % 60;
    return rm ? h + 'h ' + rm + 'm' : h + 'h';
  }

  function getStreak(state) {
    if (Array.isArray(state?.activityLog) && state.activityLog.length) {
      return computeStudyTime(state.activityLog).streak;
    }
    const t = normalizeStudyTime(state?.studyTime);
    return recalcStreak(t.byDay, null, localDayKey(Date.now()));
  }

  function getMonthSec(state) {
    return normalizeStudyTime(state?.studyTime).monthSec;
  }

  function getTotalSec(state) {
    return normalizeStudyTime(state?.studyTime).totalSec;
  }

  // QA #9: exam topics are stored as slugs ("gym", "school_life") and leaked into the UI.
  const TOPIC_LABELS = { gym: 'Gym & fitness', 'travel-hotels': 'Travel & hotels', school_life: 'School life' };
  function topicLabel(topic) {
    const t = String(topic || '').trim();
    if (!/^[a-z][a-z0-9_-]*$/.test(t)) return t;
    if (TOPIC_LABELS[t]) return TOPIC_LABELS[t];
    const words = t.replace(/[_-]+/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  function prettyLabel(label) {
    const parts = String(label || '').split(' · ');
    if (parts.length > 1) parts[parts.length - 1] = topicLabel(parts[parts.length - 1]);
    return parts.join(' · ');
  }

  function activityForGoal(activityLog, goal) {
    const log = Array.isArray(activityLog) ? activityLog : [];
    if (!goal) return log;
    // QA #39/#61: entries without a goal showed under every goal (a Cambridge exam in the
    // Goethe workspace), and an exam taken while another goal was active went to that goal.
    // The exam's own language and level decide; legacy entries without them only show when
    // there is a single goal to attach them to.
    const goals = typeof S !== 'undefined' && Array.isArray(S.goals) ? S.goals : [];
    return log.filter((a) => {
      if (a.lang && a.level) {
        return a.lang === String(goal.subject || '').toLowerCase() && a.level === String(goal.level || '').toUpperCase();
      }
      if (a.goalId) return a.goalId === goal.id;
      return goals.length <= 1;
    });
  }

  function studySecForGoal(activityLog, goal) {
    return activityForGoal(activityLog, goal).reduce((sum, a) => sum + (Number(a.sec) || 0), 0);
  }

  function activityIcon(type) {
    if (type === 'exam' || type === 'quick') return '📝';
    if (type === 'vocab_quiz') return '⚡';
    if (type === 'flashcards') return '▭';
    if (type === 'oral') return '🎤';
    return '📖';
  }

  function mergeActivity(local, server) {
    const map = new Map();
    for (const raw of [...(server || []), ...(local || [])]) {
      const a = normalizeActivityEntry(raw);
      if (!a) continue;
      const prev = map.get(a.id);
      if (!prev || a.ts >= prev.ts) map.set(a.id, a);
    }
    return [...map.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 100);
  }

  function mergeStudyTime(local, server, mergedActivity) {
    if (Array.isArray(mergedActivity) && mergedActivity.length) {
      return computeStudyTime(mergedActivity);
    }
    const l = normalizeStudyTime(local);
    const s = normalizeStudyTime(server);
    const byDay = { ...s.byDay };
    Object.entries(l.byDay || {}).forEach(([day, sec]) => {
      byDay[day] = Math.max(byDay[day] || 0, sec);
    });
    const today = localDayKey(Date.now());
    const mk = monthKey(Date.now());
    let monthSec = 0;
    let totalSec = 0;
    Object.entries(byDay).forEach(([day, sec]) => {
      totalSec += sec;
      if (day.startsWith(mk)) monthSec += sec;
    });
    const activeDays = activeDaysFromLog(mergedActivity);
    return {
      streak: recalcStreak(byDay, activeDays, today),
      lastActiveDay: [l.lastActiveDay, s.lastActiveDay].sort().pop() || today,
      monthKey: mk,
      monthSec,
      totalSec,
      byDay,
    };
  }

  window.ActivityTrack = {
    localDayKey,
    defaultStudyTime,
    normalizeStudyTime,
    computeStudyTime,
    beginSession,
    pauseSession,
    openSessionType,
    elapsedSec,
    flushSession,
    hasOpenSession,
    recordSession,
    formatDuration,
    getStreak,
    getMonthSec,
    getTotalSec,
    activityForGoal,
    topicLabel,
    prettyLabel,
    studySecForGoal,
    activityIcon,
    mergeActivity,
    mergeStudyTime,
  };
})();
