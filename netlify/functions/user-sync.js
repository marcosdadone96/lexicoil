'use strict';

/**
 * user-sync — GET/PUT user data (burned, flashcards, history, quota, preferences).
 *
 * Storage strategy:
 *   • If SUPABASE_SERVICE_ROLE_KEY is set → Supabase primary, Blobs secondary (dual-write)
 *   • Otherwise → Netlify Blobs only (original behaviour)
 *
 * This allows a zero-downtime migration: existing data in Blobs is served until
 * Supabase is populated, after which Supabase becomes the authoritative source.
 */

const { getStoreForEvent }    = require('./lib/blobStore.js');
const { aiLive } = require('../../js/config/aiMode.js');
const { getJwtSecret, requireAuth, syncKey, userKey } = require('./lib/authLib.js');
const { corsHeaders, parseJsonBody, jsonResponse } = require('./lib/http.js');
const sb = require('./lib/supabaseAdmin.js');
const { resolvePlan, getMonthKey } = require('./lib/quotaLib.js');
const { aiMaxForPlan } = require('./lib/freeTrialLib.js');
const { processVocabSyncForBg } = require('./lib/vocabBgQuota.js');
const { syncVocabBgSweepQueue } = require('./lib/vocabBgSweepQueue.js');
const crypto = require('crypto');
const VocabQuality = require('../../js/engine/vocabQuality.js');
const AnalyticsStore = require('../../js/library/AnalyticsStore.js');
const BurnedRegistry = require('../../js/library/BurnedRegistry.js');

const MAX_BODY = 900_000;

// Server time is authoritative: a client clock set in the future (or a
// poisoned payload) must not make updatedAt/deletedAt win forever.
const TS_SKEW_MS = 5 * 60 * 1000;
function safeTs(value) {
  const ts = Number(value);
  return Number.isFinite(ts) && ts > 0 && ts <= Date.now() + TS_SKEW_MS ? ts : 0;
}
function clampEntryTs(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const out = { ...entry };
  for (const k of ['updatedAt', 'createdAt', 'savedAt']) {
    if (out[k] != null && Number.isFinite(Number(out[k]))) out[k] = safeTs(out[k]);
  }
  return out;
}

// ── Sanitise payload (same as before — keeps limits / types safe) ─────────────
function sanitizeSync(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const flashcards  = Array.isArray(src.flashcards)  ? src.flashcards.slice(0, 500).map(clampEntryTs)  : [];
  const history     = Array.isArray(src.history)     ? src.history.slice(0, 200)     : [];
  const savedExams  = Array.isArray(src.savedExams)  ? src.savedExams.slice(0, 50)   : [];
  const savedQuizzes = Array.isArray(src.savedQuizzes) ? [...src.savedQuizzes].sort((a,b)=>entryTs(b)-entryTs(a)).slice(0, 30).map(clampEntryTs) : [];
  const activityLog = Array.isArray(src.activityLog) ? src.activityLog.slice(0, 100) : [];

  const studyTime = src.studyTime && typeof src.studyTime === 'object'
    ? {
        streak:        Math.max(0, Math.min(Number(src.studyTime.streak) || 0, 9999)),
        lastActiveDay: String(src.studyTime.lastActiveDay || '').slice(0, 10),
        monthKey:      String(src.studyTime.monthKey || '').slice(0, 7),
        monthSec:      Math.max(0, Math.min(Number(src.studyTime.monthSec) || 0, 9999999)),
        totalSec:      Math.max(0, Math.min(Number(src.studyTime.totalSec) || 0, 99999999)),
        byDay: src.studyTime.byDay && typeof src.studyTime.byDay === 'object' ? src.studyTime.byDay : {},
      }
    : { streak: 0, lastActiveDay: '', monthKey: '', monthSec: 0, totalSec: 0, byDay: {} };

  const mastery = src.mastery && typeof src.mastery === 'object' && src.mastery.profiles
    ? {
        profiles: Object.fromEntries(
          Object.entries(src.mastery.profiles).slice(0, 40).map(([key, profile]) => {
            const p = profile && typeof profile === 'object' ? profile : {};
            const trimTags = (map) =>
              Object.fromEntries(
                Object.entries(map || {}).slice(0, 120).map(([tag, stat]) => [
                  String(tag).slice(0, 80),
                  {
                    correct: Math.max(0, Math.min(Number(stat?.correct) || 0, 99999)),
                    total:   Math.max(0, Math.min(Number(stat?.total)   || 0, 99999)),
                    streak:  Math.max(0, Math.min(Number(stat?.streak)  || 0, 999)),
                  },
                ]),
              );
            return [String(key).slice(0, 80), {
              grammarTags:    trimTags(p.grammarTags),
              topicTags:      trimTags(p.topicTags),
              modules:        trimTags(p.modules),
              vocabularyGaps: Object.fromEntries(
                Object.entries(p.vocabularyGaps || {}).slice(0, 200).map(([w, c]) => [
                  String(w).slice(0, 60), Math.max(0, Math.min(Number(c) || 0, 999)),
                ]),
              ),
              itemStats: Object.fromEntries(
                Object.entries(p.itemStats || {}).slice(0, 2000).map(([id, stat]) => [
                  String(id).slice(0, 160),
                  {
                    correct: Math.max(0, Math.min(Number(stat?.correct) || 0, 99999)),
                    total: Math.max(0, Math.min(Number(stat?.total) || 0, 99999)),
                    module: stat?.module ? String(stat.module).slice(0, 40) : null,
                    teil: stat?.teil ?? null,
                  },
                ]),
              ),
              productionGrammar: p.productionGrammar && typeof p.productionGrammar === 'object' ? p.productionGrammar : {},
              examsTaken:  Math.max(0, Math.min(Number(p.examsTaken)  || 0, 9999)),
              lastUpdated: Math.max(0, Math.min(Number(p.lastUpdated) || 0, 9999999999999)),
            }];
          }),
        ),
      }
    : { profiles: {} };

  const trimTsMap = (map, keyMax) => {
    if (!map || typeof map !== 'object') return {};
    return Object.fromEntries(
      Object.entries(map).slice(0, 50000).map(([k, ts]) => [
        String(k).slice(0, keyMax),
        Math.max(0, Math.min(Number(ts) || 0, 9999999999999)),
      ]),
    );
  };
  const burned = src.burned && typeof src.burned === 'object'
    ? {
        v:      2,
        keys:   Array.isArray(src.burned.keys) ? src.burned.keys.slice(0, 50000).map((k) => String(k).slice(0, 32))  : [],
        ids:    Array.isArray(src.burned.ids)  ? src.burned.ids.slice(0, 50000).map((id) => String(id).slice(0, 120)) : [],
        keysTs: trimTsMap(src.burned.keysTs, 32),
        idsTs:  trimTsMap(src.burned.idsTs, 120),
      }
    : { v: 2, keys: [], ids: [], keysTs: {}, idsTs: {} };

  const quota = src.quota && typeof src.quota === 'object'
    ? { month: String(src.quota.month || '').slice(0, 16), used: Math.max(0, Math.min(Number(src.quota.used) || 0, 999)) }
    : { month: '', used: 0 };

  const preferences = src.preferences && typeof src.preferences === 'object'
    ? {
        translationLangs: Array.isArray(src.preferences.translationLangs) ? src.preferences.translationLangs.slice(0, 10).map((l) => String(l).slice(0, 5)) : ['en'],
        ttsVoices: src.preferences.ttsVoices && typeof src.preferences.ttsVoices === 'object' ? src.preferences.ttsVoices : {},
      }
    : { translationLangs: ['en'], ttsVoices: {} };

  const goals = Array.isArray(src.goals)
    ? src.goals.slice(0, 50).filter((g) => g && g.id)
    : [];
  const activeGoalId = src.activeGoalId ? String(src.activeGoalId).slice(0, 80) : null;

  const deletedSavedExams = Array.isArray(src.deletedSavedExams)
    ? src.deletedSavedExams.slice(0, 500).filter((t) => t && t.id).map((t) => ({
        id: String(t.id).slice(0, 120),
        deletedAt: safeTs(t.deletedAt),
      }))
    : [];

  const deletedSavedQuizzes = Array.isArray(src.deletedSavedQuizzes)
    ? src.deletedSavedQuizzes.slice(0, 500).filter((t) => t && t.id).map((t) => ({
        id: String(t.id).slice(0, 120),
        deletedAt: safeTs(t.deletedAt),
      }))
    : [];

  const deletedFlashcards = Array.isArray(src.deletedFlashcards)
    ? src.deletedFlashcards.slice(0, 1000).filter((t) => t && t.key).map((t) => ({
        key: String(t.key).slice(0, 120),
        deletedAt: safeTs(t.deletedAt),
      }))
    : [];

  const tombstoneList = (raw) => Array.isArray(raw)
    ? raw.slice(0, 500).filter((t) => t && t.id).map((t) => ({ id: String(t.id).slice(0, 120), deletedAt: safeTs(t.deletedAt) }))
    : [];
  const deletedGoals = tombstoneList(src.deletedGoals);
  const savedPhrases = Array.isArray(src.savedPhrases) ? [...src.savedPhrases].sort((a,b)=>entryTs(b)-entryTs(a)).slice(0, 25).map(clampEntryTs) : [];
  const deletedSavedPhrases = tombstoneList(src.deletedSavedPhrases);
  const savedListening = Array.isArray(src.savedListening) ? [...src.savedListening].sort((a,b)=>entryTs(b)-entryTs(a)).slice(0, 10).map(clampEntryTs) : [];
  const deletedSavedListening = tombstoneList(src.deletedSavedListening);
  const savedFlashcardSets = Array.isArray(src.savedFlashcardSets) ? [...src.savedFlashcardSets].sort((a,b)=>entryTs(b)-entryTs(a)).slice(0, 25).map(clampEntryTs) : [];
  const deletedSavedFlashcardSets = tombstoneList(src.deletedSavedFlashcardSets);

  const notebook =
    src.notebook && typeof src.notebook === 'object' && Array.isArray(src.notebook.tabs)
      ? {
          tabs: src.notebook.tabs.slice(0, 100).map((t) => ({
            id: String(t.id || '').slice(0, 80),
            title: String(t.title || 'Notes').slice(0, 80),
            lang: String(t.lang || 'de').slice(0, 5),
            level: String(t.level || 'B1').slice(0, 4),
            examId: t.examId ? String(t.examId).slice(0, 120) : null,
            html: String(t.html || '').slice(0, 100000),
            updatedAt: Math.max(0, Math.min(Number(t.updatedAt) || 0, 9999999999999)),
          })),
        }
      : { tabs: [] };

  const activeSessions = sanitizeActiveSessionsMap(src.activeSessions);

  return {
    flashcards, history, savedExams, savedQuizzes, activityLog, studyTime, mastery, burned, quota, preferences,
    goals, activeGoalId, deletedGoals, savedPhrases, deletedSavedPhrases, savedListening, deletedSavedListening, savedFlashcardSets, deletedSavedFlashcardSets, deletedSavedExams, deletedSavedQuizzes, deletedFlashcards, notebook, activeSessions, updatedAt: Date.now(),
  };
}

function sanitizeActiveSessionsMap(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  let count = 0;
  for (const [goalId, s] of Object.entries(raw)) {
    if (count >= 20) break;
    if (!goalId || !s) continue;
    const examSavedId = s.examSavedId || s.examData?._savedId || s.examData?._flightId || null;
    if (!s.examData && !examSavedId) continue;
    const mode = s.mode === 'official' || s.mode === 'real' ? 'official' : 'practice';
    const entry = {
      goalId: String(goalId).slice(0, 80),
      mode,
      subject: String(s.subject || s.examData?.lang || '').slice(0, 5),
      level: String(s.level || s.examData?.level || '').slice(0, 4),
      examSavedId: examSavedId ? String(examSavedId).slice(0, 120) : null,
      answers: s.answers && typeof s.answers === 'object' ? s.answers : {},
      gapAnswers: s.gapAnswers && typeof s.gapAnswers === 'object' ? s.gapAnswers : {},
      fieldValues: s.fieldValues && typeof s.fieldValues === 'object' ? s.fieldValues : {},
      scrollY: Math.max(0, Math.min(Number(s.scrollY) || 0, 999999)),
      markedWords: Array.isArray(s.markedWords) ? s.markedWords.slice(0, 500) : [],
      startedAt: Math.max(0, Math.min(Number(s.startedAt) || 0, 9999999999999)),
      timerEndsAt: s.timerEndsAt ? Math.max(0, Math.min(Number(s.timerEndsAt), 9999999999999)) : null,
      updatedAt: Math.max(0, Math.min(Number(s.updatedAt) || 0, 9999999999999)),
      vocabLang: String(s.vocabLang || 'en').slice(0, 5),
    };
    if (s.examData && !examSavedId) entry.examData = s.examData;
    out[String(goalId).slice(0, 80)] = entry;
    count++;
  }
  return out;
}

function mergeSavedExamsPut(existing, incoming) {
  const byId = new Map();
  for (const e of existing || []) {
    if (e?.id) byId.set(String(e.id), e);
  }
  for (const e of incoming || []) {
    if (!e?.id) continue;
    const sid = String(e.id);
    const prev = byId.get(sid);
    if (e.dataOmitted && prev?.data) {
      const { dataOmitted, ...rest } = e;
      byId.set(sid, { ...prev, ...rest, data: prev.data });
    } else {
      byId.set(sid, { ...prev, ...e });
    }
  }
  return [...byId.values()].slice(0, 50);
}

function savedQuizTs(q) {
  const m = String(q?.id || '').match(/^[a-z]+_([0-9a-z]+)_/i);
  const fromId = m ? safeTs(parseInt(m[1], 36)) : 0;
  return safeTs(q?.updatedAt) || safeTs(q?.createdAt) || (fromId > 1577836800000 ? fromId : 0);
}
function mergeSavedQuizzesPut(existing, incoming, tombstones) {
  const byId = new Map();
  for (const q of [...(existing || []), ...(incoming || [])]) {
    if (!q?.id) continue;
    const sid = String(q.id);
    const prev = byId.get(sid);
    if (!prev || savedQuizTs(q) >= savedQuizTs(prev)) byId.set(sid, q);
  }
  return [...byId.values()]
    .filter((q) => !(tombstones || []).some(
      (t) => String(t.id) === String(q.id) && safeTs(t.deletedAt) >= savedQuizTs(q),
    ))
    .sort((a, b) => savedQuizTs(b) - savedQuizTs(a))
    .slice(0, 30);
}

function mergeActiveSessionsPut(existing, incoming) {
  const out = { ...(existing && typeof existing === 'object' ? existing : {}) };
  for (const [goalId, s] of Object.entries(incoming || {})) {
    if (!goalId || !s) continue;
    const prev = out[goalId];
    if (!s.examData && prev?.examData) {
      out[goalId] = { ...prev, ...s, examData: prev.examData };
    } else {
      out[goalId] = { ...prev, ...s };
    }
  }
  return sanitizeActiveSessionsMap(out);
}

function idTs(e){const m=String(e?.id||'').match(/^[a-z]+_([0-9a-z]+)_/i);if(!m)return 0;const ts=parseInt(m[1],36);return Number.isFinite(ts)&&ts>1577836800000?safeTs(ts):0;}
function entryTs(e){return safeTs(e?.updatedAt)||safeTs(e?.createdAt)||safeTs(e?.savedAt)||idTs(e)||(Number(e?.id)>1e12?Number(e.id):0);}
function mergeById(existing,incoming,tombstones,cap){
  const map=new Map();
  for(const e of [...(existing||[]),...(incoming||[])]){
    if(!e?.id)continue;const id=String(e.id);const prev=map.get(id);
    if(!prev||entryTs(e)>=entryTs(prev))map.set(id,prev?{...prev,...e}:e);
  }
  return [...map.values()]
    .filter((e)=>!(tombstones||[]).some((t)=>String(t.id)===String(e.id)&&safeTs(t.deletedAt)>=entryTs(e)))
    .sort((a,b)=>entryTs(b)-entryTs(a)).slice(0,cap);
}
function historyKey(h){return h?.id!=null&&h.id!==''?`id:${h.id}`:`${h?.date||h?.completedAt||''}|${h?.level||''}|${h?.lang||''}|${h?.topic||''}`;}
function mergeHistoryPut(existing,incoming){
  const map=new Map();
  for(const h of [...(existing||[]),...(incoming||[])]){
    if(!h)continue;const k=historyKey(h);const prev=map.get(k);
    // Incoming may be slimmed for transport: never let it erase rich fields.
    map.set(k,prev?{...prev,...h,correction:h.correction||prev.correction,moduleResults:h.moduleResults||prev.moduleResults,writingEvals:h.writingEvals||prev.writingEvals,speakingEvals:h.speakingEvals||prev.speakingEvals}:h);
  }
  return [...map.values()].sort((a,b)=>entryTs(b)-entryTs(a)).slice(0,200);
}
function mergeActivityPut(existing,incoming){
  const map=new Map();
  for(const a of [...(existing||[]),...(incoming||[])]){
    if(!a)continue;const id=String(a.id||`act_${a.ts||0}`);const prev=map.get(id);
    if(!prev||Number(a.ts||0)>=Number(prev.ts||0))map.set(id,{...a,id});
  }
  return [...map.values()].sort((a,b)=>Number(b.ts||0)-Number(a.ts||0)).slice(0,100);
}
function mergeStudyTimePut(existing,incoming,activityLog){
  const byDay={};
  for(const src of [existing,incoming])for(const [day,sec] of Object.entries(src?.byDay||{}))byDay[day]=Math.max(byDay[day]||0,Number(sec)||0);
  const month=new Date().toISOString().slice(0,7);
  let monthSec=0,totalSec=0;
  for(const [day,sec] of Object.entries(byDay)){totalSec+=sec;if(day.startsWith(month))monthSec+=sec;}
  const days=new Set(Object.keys(byDay).filter((d)=>(byDay[d]||0)>=30));
  for(const a of activityLog||[])if(a?.day&&(Number(a.sec)>=30||a.type==='exam'))days.add(a.day);
  let streak=0;const d=new Date();d.setHours(12,0,0,0);
  for(let i=0;i<400;i++){const k=d.toISOString().slice(0,10);if(!days.has(k))break;streak++;d.setDate(d.getDate()-1);}
  return {streak,lastActiveDay:[existing?.lastActiveDay||'',incoming?.lastActiveDay||''].sort().pop()||'',monthKey:month,monthSec,totalSec,byDay};
}
function mergeNotebookPut(existing,incoming){
  const tabs=mergeById(existing?.tabs,incoming?.tabs,[],100);
  return {tabs};
}
function mergeSyncPut(existing, incoming) {
  const base = existing && typeof existing === 'object' ? existing : {};
  const inc = incoming && typeof incoming === 'object' ? incoming : {};
  const deletedFlashcards = mergeTombstones(base.deletedFlashcards, inc.deletedFlashcards);
  const deletedSavedQuizzes = mergeTombstones(base.deletedSavedQuizzes, inc.deletedSavedQuizzes);
  const deletedSavedExams = mergeTombstones(base.deletedSavedExams, inc.deletedSavedExams);
  const deletedGoals = mergeTombstones(base.deletedGoals, inc.deletedGoals);
  const deletedSavedPhrases = mergeTombstones(base.deletedSavedPhrases, inc.deletedSavedPhrases);
  const deletedSavedListening = mergeTombstones(base.deletedSavedListening, inc.deletedSavedListening);
  const deletedSavedFlashcardSets = mergeTombstones(base.deletedSavedFlashcardSets, inc.deletedSavedFlashcardSets);
  const goals = mergeById(base.goals, inc.goals, deletedGoals, 50);
  const activityLog = mergeActivityPut(base.activityLog, inc.activityLog);
  const activeGoalId = goals.some((g)=>String(g.id)===String(inc.activeGoalId)) ? inc.activeGoalId
    : goals.some((g)=>String(g.id)===String(base.activeGoalId)) ? base.activeGoalId
    : goals[0]?.id || null;
  return sanitizeSync({
    ...base,
    ...inc,
    flashcards: VocabQuality.mergeCards(base.flashcards, inc.flashcards, deletedFlashcards),
    deletedFlashcards,
    deletedSavedQuizzes,
    deletedSavedExams,
    deletedGoals,
    deletedSavedPhrases,
    deletedSavedListening,
    deletedSavedFlashcardSets,
    goals,
    activeGoalId,
    history: mergeHistoryPut(base.history, inc.history),
    mastery: AnalyticsStore.mergeProfiles(base.mastery || {profiles:{}}, inc.mastery || {profiles:{}}),
    notebook: mergeNotebookPut(base.notebook, inc.notebook),
    activityLog,
    studyTime: mergeStudyTimePut(base.studyTime, inc.studyTime, activityLog),
    burned: BurnedRegistry.mergeBurned(base.burned, inc.burned),
    savedPhrases: mergeById(base.savedPhrases, inc.savedPhrases, deletedSavedPhrases, 25),
    savedListening: mergeById(base.savedListening, inc.savedListening, deletedSavedListening, 10),
    savedFlashcardSets: mergeById(base.savedFlashcardSets, inc.savedFlashcardSets, deletedSavedFlashcardSets, 25),
    savedExams: mergeSavedExamsPut(base.savedExams, inc.savedExams),
    savedQuizzes: mergeSavedQuizzesPut(base.savedQuizzes, inc.savedQuizzes, deletedSavedQuizzes),
    activeSessions: mergeActiveSessionsPut(base.activeSessions, inc.activeSessions),
    updatedAt: Date.now(),
  });
}

const TOMBSTONE_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

function mergeTombstones(local, server) {
  const map = new Map();
  for (const t of [...(server || []), ...(local || [])]) {
    if (!t) continue;
    const mapKey = t.id != null ? `i:${t.id}` : t.key != null ? `k:${t.key}` : null;
    if (!mapKey) continue;
    const prev = map.get(mapKey);
    const ts = Number(t.deletedAt) || 0;
    const prevTs = Number(prev?.deletedAt) || 0;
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

function fcKey(fc) {
  // Identity: lang+certification+level+lemma+POS+sense; legacy cards
  // without language stay quarantined and never merge with classified ones.
  return VocabQuality.identityKey(fc);
}

function isFcTombstoned(fc, tombstones) {
  return VocabQuality.isTombstoned(fc, tombstones);
}

function mergeFlashcardsForGet(blobCards, sbCards, tombstones) {
  // VocabQuality owns the timestamp rule (updatedAt, never nextReview).
  return VocabQuality.mergeCards(blobCards, sbCards, tombstones);
}

function fcTombstonesToDeleteKeys(tombstones) {
  return (tombstones || []).map((t) => {
    const parts = String(t.key || '').split('|');
    if (parts.length >= 6) return { word: parts[3] || '', lang: parts[0] || '' };
    if (parts[0] === 'legacy') return { word: parts[1] || '', lang: '' };
    return { word: parts[0] || '', lang: parts[1] || '' };
  }).filter((k) => k.word);
}

function savedExamTs(e) {
  return Date.parse(e?.savedAt) || Number(e?.id) || 0;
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

function mergeSavedExamsForGet(blobExams, sbExams, tombstones) {
  const map = new Map();
  for (const e of [...(sbExams || []), ...(blobExams || [])]) {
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

// ── Read from Supabase, merge with Blobs data ─────────────────────────────────
async function readFromSupabase(userId) {
  try {
    const [burnedData, flashcards, history, savedExams, quota, prefs] = await Promise.all([
      sb.getBurned(userId),
      sb.getFlashcards(userId),
      sb.getHistory(userId, 200),
      sb.getSavedExams(userId, 50),
      sb.getQuota(userId),
      sb.getPreferences(userId),
    ]);
    return {
      burned: { v: 1, ids: burnedData.ids, keys: [] },
      flashcards: flashcards.map((f) => {
        const lang = f.lang || '';
        const translation = f.translation || null;
        const fc = {
          word: f.word,
          translation,
          context: f.context,
          wordType: f.word_type,
          lang,
          sourceLang: lang,
          level: f.level,
          grammarTags: f.grammar_tags || [],
          sourceExamId: f.source_exam_id,
          createdAt: f.created_at,
          savedAt: f.created_at ? Date.parse(f.created_at) : Date.now(),
        };
        if (translation) fc.translations = { en: translation };
        return fc;
      }),
      savedExams,
      history: history.map((h) => ({
        lang: h.lang, level: h.level, score: h.score,
        totalQuestions: h.total_questions, correctAnswers: h.correct_answers,
        examSource: h.exam_source, completedAt: h.completed_at,
      })),
      quota: { month: quota.month, used: quota.used },
      preferences: {
        translationLangs: prefs?.translation_langs || ['en'],
        ttsVoices: prefs?.tts_voices || {},
      },
    };
  } catch (err) {
    console.error('[user-sync] Supabase read error:', err.message);
    return null;
  }
}

// ── Write to Supabase ─────────────────────────────────────────────────────────
async function writeToSupabase(userId, email, data) {
  try {
    const ops = [];

    // Upsert profile
    ops.push(sb.upsertUserProfile(userId, email));

    // Burned IDs (append-only — we never shrink)
    if (data.burned?.ids?.length) {
      ops.push(sb.addBurned(userId, data.burned.ids));
    }

    // Flashcards
    const fcTombstones = data.deletedFlashcards || [];
    const cardsToUpsert = (data.flashcards || []).filter(
      (f) => f?.word && !isFcTombstoned(f, fcTombstones),
    );
    const liveKeys = new Set(cardsToUpsert.map((f) => fcKey(f)));
    const fcTombstonesToDelete = fcTombstones.filter((t) => !liveKeys.has(String(t.key)));
    if (cardsToUpsert.length) {
      const cards = cardsToUpsert.map((f) => ({
        lang:          f.lang || f.sourceLang || '',
        level:         f.level || '',
        word:          f.word  || '',
        translation:   f.translation || (f.translations && (f.translations.en || f.translations.es || Object.values(f.translations).find(Boolean))) || null,
        context:       f.context      || null,
        word_type:     f.wordType     || null,
        grammar_tags:  f.grammarTags  || [],
        source_exam_id: f.sourceExamId || null,
      }));
      ops.push(sb.upsertFlashcards(userId, cards));
    }
    if (fcTombstonesToDelete.length) {
      ops.push(sb.deleteFlashcards(userId, fcTombstonesToDeleteKeys(fcTombstonesToDelete)));
    }

    // Exam history (relational mirror; rich fields stay in Blobs)
    if (data.history?.length) {
      ops.push(sb.upsertHistory(userId, data.history));
    }

    const tombstones = data.deletedSavedExams || [];
    const tombstoneIds = new Set(tombstones.map((t) => String(t.id)));
    const savedToUpsert = (data.savedExams || []).filter((e) => e?.id && !tombstoneIds.has(String(e.id)));
    if (savedToUpsert.length) {
      ops.push(sb.upsertSavedExams(userId, savedToUpsert));
    }
    if (tombstones.length) {
      ops.push(sb.deleteSavedExams(userId, tombstones));
    }

    // Preferences
    if (data.preferences) {
      ops.push(sb.upsertPreferences(userId, {
        translation_langs: data.preferences.translationLangs || ['en'],
        tts_voices:        data.preferences.ttsVoices        || {},
      }));
    }

    await Promise.allSettled(ops);
  } catch (err) {
    console.error('[user-sync] Supabase write error:', err.message);
  }
}

function vocabBgSecret() {
  return String(process.env.VOCAB_BG_INTERNAL_SECRET || process.env.AUTH_JWT_SECRET || '').trim();
}

async function fireVocabBgTrigger(event, email, requestId) {
  if (!aiLive()) return;
  const secret = vocabBgSecret();
  if (!secret) return;
  const base =
    process.env.URL ||
    process.env.DEPLOY_PRIME_URL ||
    (event.headers?.host ? `https://${event.headers.host}` : '');
  if (!base) return;
  const url = `${String(base).replace(/\/$/, '')}/.netlify/functions/vocab-bg-trigger`;
  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vocab-bg-secret': secret,
      },
      body: JSON.stringify({ email, requestId }),
    });
  } catch (err) {
    console.warn('[user-sync] vocab-bg trigger failed:', err.message);
  }
}

async function handleVocabBgAfterSync(event, store, auth, existing, merged) {
  const email = auth.email;
  const qKey = `quota:${email}`;
  const user = await store.get(userKey(email), { type: 'json' }).catch(() => null);
  const plan = resolvePlan(user);
  const month = getMonthKey();
  const aiMax = aiMaxForPlan(plan, user, month);

  const prevCards = existing?.flashcards || [];
  const nextCards = merged?.flashcards || [];
  const tombstones = merged?.deletedFlashcards || existing?.deletedFlashcards || [];

  let syncResult;
  try {
    syncResult = await processVocabSyncForBg(store, qKey, {
      prevCards,
      nextCards,
      plan,
      month,
      tombstones,
    });
  } catch (err) {
    console.warn('[user-sync] vocab-bg state update failed:', err.message);
    return;
  }

  const result = syncResult?.result || syncResult;
  const mergedRec = result?.rec;
  if (mergedRec) {
    await syncVocabBgSweepQueue(store, email, mergedRec, {
      forceEnqueue: !!result?.bulkDeferTrigger,
      reason: result?.bulkDeferTrigger ? 'bulk_defer' : 'sync',
    });
  }
  if (result?.bulkDeferTrigger) {
    console.log('[user-sync] vocab-bg trigger deferred (bulk import >20 words)');
    return;
  }
  if (!result?.eligibility?.eligible) return;

  const requestId = crypto.randomUUID();
  await fireVocabBgTrigger(event, email, requestId);
}
exports.handler = async (event) => {
  const cors = corsHeaders(event, 'GET, PUT, OPTIONS');
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors };
  if (!getJwtSecret())  return jsonResponse(503, cors, { error: 'auth_not_configured' });

  const store = getStoreForEvent(event);
  const auth = await requireAuth(event, store);
  if (!auth.ok) return jsonResponse(auth.status || 401, cors, { error: auth.error || 'unauthorized' });

  const key   = syncKey(auth.email);
  const useSupabase = sb.isConfigured();

  if (event.httpMethod === 'GET') {
    let blobData = null;
    try {
      blobData = await store.get(key, { type: 'json' });
    } catch (_) {
      blobData = null;
    }
    const base = sanitizeSync(blobData || {});

    const sbData =
      useSupabase && auth.userId ? await readFromSupabase(auth.userId) : null;

    if (sbData) {
      const deletedSavedExams = mergeTombstones(base.deletedSavedExams, sbData.deletedSavedExams);
      const deletedFlashcards = mergeTombstones(base.deletedFlashcards, sbData.deletedFlashcards);
      const merged = {
        ...base,
        flashcards: mergeFlashcardsForGet(base.flashcards, sbData.flashcards, deletedFlashcards),
        burned: BurnedRegistry.mergeBurned(base.burned, sbData.burned),
        quota: sbData.quota,
        preferences: sbData.preferences,
        history: mergeHistoryPut(base.history, sbData.history),
        savedExams: mergeSavedExamsForGet(base.savedExams, sbData.savedExams, deletedSavedExams),
        deletedSavedExams,
        deletedFlashcards,
      };
      return jsonResponse(200, cors, {
        data: sanitizeSync(merged),
        source: 'supabase+blobs',
      });
    }

    return jsonResponse(200, cors, {
      data: sanitizeSync({
        ...base,
        flashcards: mergeFlashcardsForGet(base.flashcards, [], base.deletedFlashcards),
        savedExams: mergeSavedExamsForGet(base.savedExams, [], base.deletedSavedExams),
      }),
      source: blobData ? 'blobs' : 'empty',
    });
  }

  if (event.httpMethod === 'PUT') {
    let raw = event.body;
    if (event.isBase64Encoded && typeof raw === 'string') {
      raw = Buffer.from(raw, 'base64').toString('utf8');
    }
    if (Buffer.byteLength(raw || '', 'utf8') > MAX_BODY) {
      return jsonResponse(413, cors, { error: 'payload_too_large' });
    }
    let body;
    try { body = parseJsonBody(event); } catch (_) { return jsonResponse(400, cors, { error: 'invalid_json' }); }

    const data = sanitizeSync(body.data || body);

    let existing = null;
    try {
      existing = await store.get(key, { type: 'json' });
    } catch (_) {
      existing = null;
    }
    const merged = mergeSyncPut(existing, data);

    // Dual-write: Supabase primary + Blobs backup
    const writes = [store.setJSON(key, merged)];
    if (useSupabase && auth.userId) {
      writes.push(writeToSupabase(auth.userId, auth.email, merged));
    }
    await Promise.allSettled(writes);

    try {
      await handleVocabBgAfterSync(event, store, auth, existing, merged);
    } catch (err) {
      console.warn('[user-sync] vocab-bg hook error:', err.message);
    }

    return jsonResponse(200, cors, { ok: true, updatedAt: merged.updatedAt });
  }

  return jsonResponse(405, cors, { error: 'method_not_allowed' });
};

module.exports = { handler: exports.handler, sanitizeSync, mergeSyncPut, mergeHistoryPut };
