const Auth = (() => {
  const TOKEN_KEY = 'lc_token';
  const GUEST_KEY = 'lc_guest';

  let cloudEnabled = null;
  let localMode = false;
  let supabaseEnabled = false;
  let authConfig = null;
  let authListenerBound = false;

  function isGuest() {
    return localStorage.getItem(GUEST_KEY) === '1';
  }

  function clearGuest() {
    localStorage.removeItem(GUEST_KEY);
  }

  const OWNER_KEY='lc_state_owner';
  const USER_STATE_KEYS=['lc_fc','lc_fc_del','lc_hist','lc_saved','lc_saved_del','lc_saved_quizzes','lc_saved_quizzes_del','lc_saved_phrases','lc_saved_phrases_del','lc_saved_listening','lc_saved_listening_del','lc_saved_flashcard_sets','lc_saved_flashcard_sets_del','lc_goals_del','lc_activity','lc_time','lc_mastery','lc_burned','lc_goals','lc_active_goal','lc_goal','lc_notes','lc_quota','lc_active_sessions','lc_exam_progress_active','lc_profiles','lc_active_profile','lc_show_beta'];
  function ownerId(user){return String(user?.id||user?.email||'').trim().toLowerCase();}
  function resetUserMemory(){if(typeof S==='undefined')return;S.flashcards=[];S.deletedFlashcards=[];S.history=[];S.savedExams=[];S.deletedSavedExams=[];S.savedQuizzes=[];S.deletedSavedQuizzes=[];S.savedPhrases=[];S.deletedSavedPhrases=[];S.savedListening=[];S.deletedSavedListening=[];S.savedFlashcardSets=[];S.deletedSavedFlashcardSets=[];S.deletedGoals=[];S.activityLog=[];S.studyTime={};S.goals=[];S.activeGoalId=null;S.notebook={tabs:[]};S.activeSessionsByGoal={};S.activeSession=null;S.examData=null;S.quotaUsed=0;}
  function clearUserStateKeys(){USER_STATE_KEYS.forEach(k=>{try{localStorage.removeItem(k);}catch(_){}});resetUserMemory();}
  function guardStateOwner(user){
    const next=ownerId(user);if(!next)return;
    let prev='';try{prev=localStorage.getItem(OWNER_KEY)||'';}catch(_){}
    if(!prev){try{const cached=JSON.parse(localStorage.getItem('lc_user')||'null');prev=ownerId(cached);}catch(_){}}
    // Legacy state with no provable owner, or another account's state, must never merge into this login.
    if(prev!==next)clearUserStateKeys();
    try{localStorage.setItem(OWNER_KEY,next);}catch(_){}
  }
  const ARCHIVE_PREFIX='lc_state_archive:';
  function archiveLocalState(){
    const owner=localStorage.getItem(OWNER_KEY)||ownerId(typeof S!=='undefined'?S.user:null);
    if(!owner||owner==='guest@lexicoil.com')return false;
    try{localStorage.setItem(ARCHIVE_PREFIX+owner,JSON.stringify({savedAt:Date.now(),data:localSyncSnapshot()}));return true;}catch(_){return false;}
  }
  function archivedLocalState(owner){
    try{const raw=localStorage.getItem(ARCHIVE_PREFIX+owner);const parsed=raw?JSON.parse(raw):null;return parsed?.data&&typeof parsed.data==='object'?parsed.data:null;}catch(_){return null;}
  }
  function clearArchivedLocalState(owner){try{localStorage.removeItem(ARCHIVE_PREFIX+owner);}catch(_){}}
  function continueAsGuest() {
    clearGuest();
    localStorage.setItem(GUEST_KEY, '1');
    clearLegacyToken();
    applyUser({
      name: 'Guest',
      email: 'guest@lexicoil.com',
      avatar: 'G',
      plan: 'free',
      pro: false,
      guest: true,
      isAdmin: false,
    });
  }

  function clearLegacyToken() {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (_) {
      /* ignore */
    }
  }

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  /** @deprecated Do not store JWT in localStorage — HttpOnly cookie is authoritative. Clears legacy token only. */
  function setToken(token) {
    if (!token) clearLegacyToken();
  }

  function authHeaders(extra = {}) {
    const h = { 'Content-Type': 'application/json', ...extra };
    const legacy = getToken();
    if (legacy) h.Authorization = `Bearer ${legacy}`;
    return h;
  }

  function apiFetch(url, options = {}) {
    return fetch(url, {
      credentials: 'include',
      ...options,
      headers: { ...authHeaders(), ...(options.headers || {}) },
    });
  }

  async function api(path, options = {}) {
    const res = await apiFetch(`/.netlify/functions/${path}`, options);
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* empty */
    }
    if (res.status === 401 && data.error === 'token_revoked') {
      handleTokenRevoked();
    }
    return { res, data };
  }

  function handleTokenRevoked() {
    archiveLocalState();
    _syncGeneration++;
    clearLegacyToken();
    clearGuest();
    clearLocalUserData();
    S.user = null;
    S.plan = 'guest';
    api('auth-logout', { method: 'POST' }).catch(() => {});
    if (typeof switchTab === 'function') switchTab('login');
    if (typeof showAuthOverlay === 'function') showAuthOverlay();
    if (typeof lcToast === 'function') {
      lcToast('Session expired. Please sign in again.', 'warn');
    }
  }

  function isLocalDevHost() {
    try {
      const h = String(location.hostname || '').toLowerCase();
      return location.protocol === 'file:' || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local');
    } catch {
      return false;
    }
  }

  async function loadAuthConfig() {
    if (authConfig) return authConfig;
    let configOk = false;
    try {
      const { res, data } = await api('auth-config');
      configOk = res.ok;
      authConfig = res.ok ? data : { enabled: false };
    } catch {
      authConfig = { enabled: false };
    }
    cloudEnabled = Boolean(authConfig.enabled);
    // Fail closed in production: a failed/disabled auth-config must never
    // turn the public site into local accounts that bypass the invite gate.
    // Local mode is a dev-only fallback on a local host.
    localMode = !cloudEnabled && configOk && isLocalDevHost();
    if (!isLocalDevHost()) {
      try { localStorage.removeItem('lc_users'); } catch (_) {}
    }
    supabaseEnabled = Boolean(authConfig.supabase);
    return authConfig;
  }

  async function checkCloudAuth() {
    if (cloudEnabled !== null) return cloudEnabled;
    await loadAuthConfig();
    return cloudEnabled;
  }

  function applyUser(user) {
    if (!user) return;
    guardStateOwner(user.guest?{email:'guest@lexicoil.com'}:user);
    if (typeof applyUserFromServer === 'function') {
      applyUserFromServer(user);
      return;
    }
    const plan = user.guest
      ? 'guest'
      : user.plan === 'pro_max'
        ? 'pro_max'
        : user.pro || user.plan === 'pro'
          ? 'pro'
          : user.plan || 'free';
    const avatar = (user.name || user.email || '?')[0].toUpperCase();
    const prevAdmin = !!(typeof S !== 'undefined' && S.user && S.user.isAdmin);
    const prevCanEdit =
      typeof S !== 'undefined' && S.user && S.user.canEditContent === true;
    const prevRole = typeof S !== 'undefined' && S.user ? S.user.adminRole : null;
    const isAdmin = user.guest
      ? false
      : user.isAdmin === undefined || user.isAdmin === null
        ? prevAdmin
        : user.isAdmin === true || user.isAdmin === 'true' || user.isAdmin === 1;
    const canEditContent = user.guest
      ? false
      : user.canEditContent === undefined || user.canEditContent === null
        ? prevCanEdit || isAdmin
        : user.canEditContent === true || user.canEditContent === 'true' || user.canEditContent === 1;
    const adminRole =
      user.adminRole !== undefined && user.adminRole !== null
        ? user.adminRole
        : prevRole || (isAdmin ? 'admin' : null);
    saveUser({
      name: user.name || 'User',
      email: user.email,
      avatar,
      plan: user.guest ? 'free' : plan,
      memberSince: user.memberSince || null,
      isAdmin,
      adminRole,
      canEditContent,
      marketingOptIn: user.marketingOptIn === true,
    });
    if (typeof S !== 'undefined') S.plan = plan;
    if (typeof applyServerQuota === 'function') {
      applyServerQuota({
        used: user.quota?.used,
        max: user.quota?.max,
        plan,
        aiUsed: user.aiCredits?.used,
        aiMax: user.aiCredits?.max,
        aiRemaining: user.aiCredits?.remaining,
        aiTotalPool: user.aiCredits?.totalPool,
        aiRollover: user.aiCredits?.rollover,
        aiTopups: user.aiCredits?.creditTopups,
        aiTrialActive: user.aiCredits?.trialActive,
      });
    }
    if (typeof applyFreeCombo === 'function') applyFreeCombo(user);
  }

  const INVITE_KEY = 'lc_beta_invite'; // shared with the landing sign-up form
  let lastExchangeError = null;

  /** Typed code first; the stored one survives the round trip to Google. */
  function readInviteCode() {
    const val = (id) => String(document.getElementById(id)?.value || '').trim();
    const onLogin = document.getElementById('registerForm')?.style.display === 'none';
    const typed = onLogin ? val('lInvite') || val('rInvite') : val('rInvite') || val('lInvite');
    if (typed) return typed;
    try {
      return localStorage.getItem(INVITE_KEY) || '';
    } catch {
      return '';
    }
  }

  function rememberInviteCode() {
    const code = readInviteCode();
    try {
      if (code) localStorage.setItem(INVITE_KEY, code);
    } catch {
      /* private mode: the typed field still works */
    }
    return code;
  }

  const OFFERS_KEY = 'lc_marketing_opt_in'; // same key on the landing; only for the trip to Google

  /** The box belongs to the register form: on the sign-in tab it does not count. */
  function offersTicked() {
    if (document.getElementById('registerForm')?.style.display === 'none') return false;
    return document.getElementById('rOffers')?.checked === true;
  }

  function storeOffers(on) {
    try {
      if (on) localStorage.setItem(OFFERS_KEY, '1');
      else localStorage.removeItem(OFFERS_KEY);
    } catch {
      /* private mode: stays off */
    }
  }

  function storedOffers() {
    try {
      return localStorage.getItem(OFFERS_KEY) === '1';
    } catch {
      return false;
    }
  }

  function authError(code) {
    const err = new Error(mapAuthError(code));
    err.code = code || '';
    return err;
  }

  /** Supabase sign-up does not know the code: check it before creating the identity. */
  async function assertInviteCode(email) {
    const { res, data } = await api('auth-invite-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, inviteCode: rememberInviteCode() }),
    });
    if (!res.ok) throw authError(data.error);
  }

  function pendingComboPayload() {
    if (typeof readRegisterComboFromForm !== 'function') return {};
    const combo = readRegisterComboFromForm();
    return { lang: combo.lang, level: combo.level };
  }

  async function exchangeSupabaseSession(accessToken, comboExtra) {
    const combo = comboExtra || pendingComboPayload();
    const { res, data } = await api('auth-supabase-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: accessToken, inviteCode: readInviteCode(), marketingOptIn: storedOffers(), ...combo }),
    });
    if (!res.ok) {
      lastExchangeError = authError(data.error);
      throw lastExchangeError;
    }
    lastExchangeError = null;
    storeOffers(false);
    try {
      localStorage.removeItem(INVITE_KEY);
    } catch {
      /* ignore */
    }
    clearGuest();
    clearLegacyToken();
    applyUser(data.user);
    await pullSync();
    const { res: meRes, data: meData } = await api('auth-me');
    if (meRes.ok) applyUser(meData.user);
    return data.user;
  }

  function localSyncSnapshot() {
    const read = (key, fallback) => {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    };
    return {
      flashcards: Array.isArray(S.flashcards) ? S.flashcards : read('lc_fc', []),
      deletedFlashcards: Array.isArray(S.deletedFlashcards) ? S.deletedFlashcards : read('lc_fc_del', []),
      history: Array.isArray(S.history) ? S.history : read('lc_hist', []),
      savedExams: Array.isArray(S.savedExams) ? S.savedExams : read('lc_saved', []),
      deletedSavedExams: Array.isArray(S.deletedSavedExams) ? S.deletedSavedExams : read('lc_saved_del', []),
      savedQuizzes: Array.isArray(S.savedQuizzes) ? S.savedQuizzes : read('lc_saved_quizzes', []),
      deletedSavedQuizzes: Array.isArray(S.deletedSavedQuizzes) ? S.deletedSavedQuizzes : read('lc_saved_quizzes_del', []),
      activityLog: Array.isArray(S.activityLog) ? S.activityLog : read('lc_activity', []),
      studyTime:
        S.studyTime && typeof S.studyTime === 'object'
          ? S.studyTime
          : read('lc_time', typeof ActivityTrack !== 'undefined' ? ActivityTrack.defaultStudyTime() : {}),
      mastery:
        typeof AnalyticsStore !== 'undefined'
          ? AnalyticsStore.exportSnapshot()
          : read('lc_mastery', { profiles: {} }),
      burned:
        typeof BurnedRegistry !== 'undefined'
          ? BurnedRegistry.toPayload()
          : read('lc_burned', { v: 1, keys: [], ids: [] }),
      savedPhrases: Array.isArray(S.savedPhrases) ? S.savedPhrases : read('lc_saved_phrases', []),
      deletedSavedPhrases: Array.isArray(S.deletedSavedPhrases) ? S.deletedSavedPhrases : read('lc_saved_phrases_del', []),
      savedListening: Array.isArray(S.savedListening) ? S.savedListening : read('lc_saved_listening', []),
      deletedSavedListening: Array.isArray(S.deletedSavedListening) ? S.deletedSavedListening : read('lc_saved_listening_del', []),
      savedFlashcardSets: Array.isArray(S.savedFlashcardSets) ? S.savedFlashcardSets : read('lc_saved_flashcard_sets', []),
      deletedSavedFlashcardSets: Array.isArray(S.deletedSavedFlashcardSets) ? S.deletedSavedFlashcardSets : read('lc_saved_flashcard_sets_del', []),
      goals: Array.isArray(S.goals) ? S.goals : read('lc_goals', []),
      deletedGoals: Array.isArray(S.deletedGoals) ? S.deletedGoals : read('lc_goals_del', []),
      activeGoalId: S.activeGoalId || localStorage.getItem('lc_active_goal') || null,
      notebook: S.notebook && typeof S.notebook === 'object' ? S.notebook : read('lc_notes', { tabs: [] }),
      activeSessions:
        typeof exportActiveSessionsForSync === 'function'
          ? exportActiveSessionsForSync()
          : read('lc_active_sessions', {}),
    };
  }

  let _syncChain = Promise.resolve();
  let _syncGeneration = 0;
  function queueSync(fn) {
    const run = _syncChain.then(fn, fn);
    _syncChain = run.catch(() => {});
    return run;
  }
  function currentOwner() {
    try { return localStorage.getItem(OWNER_KEY) || ownerId(typeof S !== 'undefined' ? S.user : null); } catch (_) { return ''; }
  }

  async function pullSync() {
    if (localMode || isGuest()) return false;
    return queueSync(() => pullSyncNow());
  }

  async function pullSyncNow() {
    if (localMode || isGuest()) return false;
    if (typeof S!=='undefined'&&S.user)guardStateOwner(S.user);
    const owner = currentOwner();
    const generation = _syncGeneration;
    let localBefore = localSyncSnapshot();
    const archived = owner ? archivedLocalState(owner) : null;
    if (archived && typeof mergeSyncPayload === 'function') {
      localBefore = mergeSyncPayload(localBefore, archived);
    }
    const { res, data } = await api('user-sync');
    if (!res.ok) return false;
    if (generation !== _syncGeneration || owner !== currentOwner()) return false;
    const server = data.data || {};
    const merged =
      typeof mergeSyncPayload === 'function'
        ? mergeSyncPayload(localBefore, server)
        : {
            flashcards: Array.isArray(server.flashcards) ? server.flashcards : localBefore.flashcards,
            deletedFlashcards: Array.isArray(server.deletedFlashcards) ? server.deletedFlashcards : localBefore.deletedFlashcards,
            history: Array.isArray(server.history) ? server.history : localBefore.history,
            savedExams: Array.isArray(server.savedExams) ? server.savedExams : localBefore.savedExams,
            deletedSavedExams: Array.isArray(server.deletedSavedExams) ? server.deletedSavedExams : localBefore.deletedSavedExams,
            savedQuizzes: Array.isArray(server.savedQuizzes) ? server.savedQuizzes : localBefore.savedQuizzes,
            deletedSavedQuizzes: Array.isArray(server.deletedSavedQuizzes) ? server.deletedSavedQuizzes : localBefore.deletedSavedQuizzes,
            activityLog: Array.isArray(server.activityLog) ? server.activityLog : localBefore.activityLog,
            studyTime: server.studyTime && typeof server.studyTime === 'object' ? server.studyTime : localBefore.studyTime,
            mastery: server.mastery && typeof server.mastery === 'object' ? server.mastery : localBefore.mastery,
            burned: server.burned && typeof server.burned === 'object' ? server.burned : localBefore.burned,
          };
    S.flashcards = merged.flashcards;
    S.deletedFlashcards = merged.deletedFlashcards || [];
    S.history = merged.history;
    S.savedExams = merged.savedExams;
    S.deletedSavedExams = merged.deletedSavedExams || [];
    S.savedQuizzes = merged.savedQuizzes || [];
    S.deletedSavedQuizzes = merged.deletedSavedQuizzes || [];
    S.savedPhrases = merged.savedPhrases || [];
    S.deletedSavedPhrases = merged.deletedSavedPhrases || [];
    S.savedListening = merged.savedListening || [];
    S.deletedSavedListening = merged.deletedSavedListening || [];
    S.savedFlashcardSets = merged.savedFlashcardSets || [];
    S.deletedSavedFlashcardSets = merged.deletedSavedFlashcardSets || [];
    S.deletedGoals = merged.deletedGoals || [];
    S.activityLog = merged.activityLog || [];
    S.studyTime = merged.studyTime || (typeof ActivityTrack !== 'undefined' ? ActivityTrack.defaultStudyTime() : {});
    if (typeof AnalyticsStore !== 'undefined' && merged.mastery) {
      AnalyticsStore.replaceSnapshot(merged.mastery);
    } else if (merged.mastery) {
      localStorage.setItem('lc_mastery', JSON.stringify(merged.mastery));
    }
    localStorage.setItem('lc_fc', JSON.stringify(S.flashcards));
    localStorage.setItem('lc_fc_del', JSON.stringify(S.deletedFlashcards));
    localStorage.setItem('lc_hist', JSON.stringify(S.history));
    localStorage.setItem('lc_saved', JSON.stringify(S.savedExams));
    localStorage.setItem('lc_saved_del', JSON.stringify(S.deletedSavedExams));
    localStorage.setItem('lc_saved_quizzes', JSON.stringify(S.savedQuizzes));
    localStorage.setItem('lc_saved_quizzes_del', JSON.stringify(S.deletedSavedQuizzes));
    localStorage.setItem('lc_saved_phrases', JSON.stringify(S.savedPhrases));
    localStorage.setItem('lc_saved_phrases_del', JSON.stringify(S.deletedSavedPhrases));
    localStorage.setItem('lc_saved_listening', JSON.stringify(S.savedListening));
    localStorage.setItem('lc_saved_listening_del', JSON.stringify(S.deletedSavedListening));
    localStorage.setItem('lc_saved_flashcard_sets', JSON.stringify(S.savedFlashcardSets));
    localStorage.setItem('lc_saved_flashcard_sets_del', JSON.stringify(S.deletedSavedFlashcardSets));
    localStorage.setItem('lc_goals_del', JSON.stringify(S.deletedGoals));
    localStorage.setItem('lc_activity', JSON.stringify(S.activityLog));
    localStorage.setItem('lc_time', JSON.stringify(S.studyTime));
    if (merged.burned) { localStorage.setItem('lc_burned', JSON.stringify(merged.burned)); if (typeof S !== 'undefined') S.burned = null; }
    if (Array.isArray(merged.goals)) {
      S.goals = merged.goals;
      localStorage.setItem('lc_goals', JSON.stringify(merged.goals));
    }
    if (merged.activeGoalId) {
      S.activeGoalId = merged.activeGoalId;
      localStorage.setItem('lc_active_goal', merged.activeGoalId);
    }
    if (typeof fixFlashcardLevels === 'function') fixFlashcardLevels();
    if (merged.notebook) {
      S.notebook = merged.notebook;
      localStorage.setItem('lc_notes', JSON.stringify(merged.notebook));
    }
    if (merged.activeSessions && typeof applyActiveSessionsFromSync === 'function') {
      applyActiveSessionsFromSync(merged.activeSessions);
    }
    if (typeof AnalyticsStore !== 'undefined') {
      localStorage.setItem(AnalyticsStore.KEY, JSON.stringify(AnalyticsStore.exportSnapshot()));
    }
    // Apply user preferences from server (translation language, TTS voice)
    const serverPrefs = server.preferences;
    if (serverPrefs) {
      const xlat = Array.isArray(serverPrefs.translationLangs) && serverPrefs.translationLangs[0];
      if (xlat && typeof setVocabUiLang === 'function') {
        setVocabUiLang(xlat);
      } else if (xlat && typeof S !== 'undefined') {
        if (typeof syncUiLangMirrors === 'function') syncUiLangMirrors(xlat);
        else S.fcLang = xlat;
        try { localStorage.setItem('lc_pref_xlat', xlat); localStorage.setItem('lc_ui_lang', xlat); } catch (_) {}
      }
      if (serverPrefs.ttsVoices && typeof setTtsVoicePref === 'function') {
        Object.entries(serverPrefs.ttsVoices || {}).forEach(([lang, voice]) => {
          if (voice) setTtsVoicePref(lang, voice);
        });
      }
    }
    if (typeof GoalStore !== 'undefined' && GoalStore.afterLoad) GoalStore.afterLoad();
    if (typeof updBadges === 'function') updBadges();
    if (typeof updQuotaUI === 'function') updQuotaUI();
    // A late pull (bootstrap timeout, token-refresh exchange) must repaint
    // what is on screen: merged goals/saved practice otherwise stay invisible
    // until the next navigation and read as lost after signing back in.
    try {
      const typing = document.activeElement?.closest?.('#goalWorkspaceScreen input, #goalWorkspaceScreen textarea, #goalWorkspaceScreen select');
      const inFlashcards = typeof _vocabHub !== 'undefined' && _vocabHub.activity === 'flashcards';
      if (!typing && !inFlashcards && document.getElementById('goalWorkspaceScreen')?.style.display === 'block'
        && typeof renderGoalWorkspace === 'function' && typeof getActiveGoal === 'function' && getActiveGoal()) {
        renderGoalWorkspace();
      } else if (document.getElementById('homeScreen')?.style.display === 'block'
        && typeof renderHomeScreen === 'function') {
        renderHomeScreen();
      }
    } catch (_) { /* repaint is best-effort; data is already applied */ }
    const pushed = await pushSyncNowInternal();
    if (pushed && owner) clearArchivedLocalState(owner);
    return pushed;
  }

  const SAVED_EXAM_DATA_SYNC_MAX = 48_000;

  function slimSavedExamsForSync(exams) {
    return (exams || []).map((e) => {
      if (!e || typeof e !== 'object' || !e.data) return e;
      let dataBytes = 0;
      try {
        dataBytes = JSON.stringify(e.data).length;
      } catch (_) {
        dataBytes = SAVED_EXAM_DATA_SYNC_MAX + 1;
      }
      if (dataBytes <= SAVED_EXAM_DATA_SYNC_MAX) return e;
      const { data, ...rest } = e;
      return { ...rest, dataOmitted: true };
    });
  }

  function slimHistoryForSync(history) {
    // Rich correction payloads made whole PUTs exceed the server cap and fail
    // silently for weeks. Readiness/weak areas need scores + tagStats only;
    // the server merge preserves rich fields it already has.
    return (history || []).map((h, i) => {
      if (!h || typeof h !== 'object') return h;
      const { correction, writingEvals, speakingEvals, ...rest } = h;
      if (i >= 10) delete rest.moduleResults;
      return rest;
    });
  }

  function slimSyncPayloadForPut(data) {
    const src = data && typeof data === 'object' ? data : {};
    return {
      ...src,
      history: slimHistoryForSync(src.history),
      savedExams: slimSavedExamsForSync(src.savedExams),
      activeSessions:
        typeof exportActiveSessionsForSync === 'function'
          ? exportActiveSessionsForSync()
          : src.activeSessions,
    };
  }

  let _pushSyncTimer = null;
  let _syncRetryTimer = null;
  let _syncWarned = false;

  function markSyncDirty(owner) {
    try { localStorage.setItem('lc_sync_dirty', owner || currentOwner() || '1'); } catch (_) {}
    if (!_syncWarned && typeof lcToast === 'function') {
      _syncWarned = true;
      lcToast('Progress could not sync yet. It is saved on this device and will retry.', 'warn', 6000);
    }
    if (_syncRetryTimer) clearTimeout(_syncRetryTimer);
    _syncRetryTimer = setTimeout(() => { _syncRetryTimer = null; void pushSyncNow(); }, 15000);
  }
  function clearSyncDirty() {
    _syncWarned = false;
    try { localStorage.removeItem('lc_sync_dirty'); } catch (_) {}
  }

  async function pushSyncNow() {
    if (localMode || isGuest()) return true;
    return queueSync(() => pushSyncNowInternal());
  }

  async function pushSyncNowInternal() {
    if (localMode || isGuest()) return true;
    const owner = currentOwner();
    const generation = _syncGeneration;
    const payload = slimSyncPayloadForPut({
      flashcards: S.flashcards,
      deletedFlashcards: S.deletedFlashcards || [],
      history: S.history,
      savedExams: S.savedExams,
      deletedSavedExams: S.deletedSavedExams || [],
      savedQuizzes: S.savedQuizzes || [],
      deletedSavedQuizzes: S.deletedSavedQuizzes || [],
      savedPhrases: S.savedPhrases || [],
      deletedSavedPhrases: S.deletedSavedPhrases || [],
      savedListening: S.savedListening || [],
      deletedSavedListening: S.deletedSavedListening || [],
      savedFlashcardSets: S.savedFlashcardSets || [],
      deletedSavedFlashcardSets: S.deletedSavedFlashcardSets || [],
      activityLog: S.activityLog || [],
      studyTime: S.studyTime || {},
      mastery:
        typeof AnalyticsStore !== 'undefined'
          ? AnalyticsStore.exportSnapshot()
          : (() => { try { return JSON.parse(localStorage.getItem('lc_mastery') || '{"profiles":{}}'); } catch (_) { return { profiles: {} }; } })(),
      burned:
        typeof BurnedRegistry !== 'undefined'
          ? BurnedRegistry.toPayload()
          : (() => { try { return JSON.parse(localStorage.getItem('lc_burned') || '{"v":1,"keys":[],"ids":[]}'); } catch (_) { return { v: 1, keys: [], ids: [] }; } })(),
      goals: Array.isArray(S.goals) ? S.goals : [],
      deletedGoals: Array.isArray(S.deletedGoals) ? S.deletedGoals : [],
      activeGoalId: S.activeGoalId || null,
      notebook: S.notebook && typeof S.notebook === 'object' ? S.notebook : { tabs: [] },
      preferences: {
        translationLangs: [typeof translationLang === 'function' ? translationLang() : S.fcLang || 'en'],
        ttsVoices: (typeof getTtsVoicePref === 'function' && S.subject)
          ? { [S.subject]: getTtsVoicePref(S.subject) }
          : {},
      },
    });
    try {
      let body = JSON.stringify({ data: payload });
      if (body.length > 800_000) {
        payload.savedExams = (payload.savedExams || []).map((e) => {
          if (!e?.data) return e;
          const { data, ...rest } = e;
          return { ...rest, dataOmitted: true };
        });
        payload.history = (payload.history || []).map((h) => {
          if (!h || typeof h !== 'object') return h;
          const { moduleResults, tagStats, ...rest } = h;
          return rest;
        });
        body = JSON.stringify({ data: payload });
      }
      if (generation !== _syncGeneration || owner !== currentOwner()) return false;
      const { res } = await api('user-sync', {
        method: 'PUT',
        headers: authHeaders(),
        body,
      });
      if (!res.ok) throw new Error(`sync_${res.status}`);
      clearSyncDirty();
      if (owner) clearArchivedLocalState(owner);
      return true;
    } catch (err) {
      if (typeof lcDebug !== 'undefined') lcDebug.warn('[sync] push failed:', err?.message || err);
      markSyncDirty(owner);
      return false;
    }
  }

  function pushSync() {
    if (localMode || isGuest()) return Promise.resolve(true);
    if (_pushSyncTimer) clearTimeout(_pushSyncTimer);
    _pushSyncTimer = setTimeout(() => {
      _pushSyncTimer = null;
      void pushSyncNow();
    }, 2000);
    return Promise.resolve(true);
  }

  async function pushSyncImmediate() {
    if (_pushSyncTimer) {
      clearTimeout(_pushSyncTimer);
      _pushSyncTimer = null;
    }
    return pushSyncNow();
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      try { if (localStorage.getItem('lc_sync_dirty')) void pushSyncNow(); } catch (_) {}
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        try { if (localStorage.getItem('lc_sync_dirty')) void pushSyncNow(); } catch (_) {}
      }
    });
  }

  function isOAuthCallbackUrl() {
    if (typeof window === 'undefined') return false;
    const q = new URLSearchParams(window.location.search);
    return q.has('code') || /access_token|refresh_token/.test(window.location.hash || '');
  }

  async function ensureSupabaseReady() {
    if (!supabaseEnabled || !authConfig) return false;
    await SupabaseAuth.init(authConfig);
    return SupabaseAuth.isReady();
  }

  function setupSupabaseAuthListener() {
    if (authListenerBound || !supabaseEnabled || !SupabaseAuth.isReady()) return;
    authListenerBound = true;
    const sb = SupabaseAuth.getClient();
    sb.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_OUT') {
        // Ignore passive SIGNED_OUT (e.g. cross-tab storage noise). Auth.logout() clears state.
        return;
      }
      if ((event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') && session?.access_token) {
        try {
          await exchangeSupabaseSession(session.access_token);
          if (typeof updUserBtn === 'function') updUserBtn();
          if (typeof refreshUserDropdown === 'function') refreshUserDropdown();
          if (typeof restoreAppShellAfterAuth === 'function' && isAppAuthenticated()) {
            const active = typeof getActiveScreenId === 'function' ? getActiveScreenId() : null;
            const ov = document.getElementById('authOverlay');
            const overlayOpen = Boolean(ov && ov.classList.contains('open'));
            if (overlayOpen || !active) restoreAppShellAfterAuth();
            else if (active === 'homeScreen' && typeof renderHomeScreen === 'function') renderHomeScreen();
          }
        } catch {
          /* keep prior token if exchange fails */
        }
      }
    });
  }

  async function waitForSupabaseSession(sb, maxMs = 10000) {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      if (data?.session?.access_token) return data.session;
      await new Promise((r) => setTimeout(r, 250));
    }
    return null;
  }

  function stripOAuthParamsFromUrl() {
    if (typeof window === 'undefined') return;
    try {
      const u = new URL(window.location.href);
      let dirty = false;
      for (const key of ['code', 'error', 'error_description', 'state']) {
        if (u.searchParams.has(key)) {
          u.searchParams.delete(key);
          dirty = true;
        }
      }
      if (/access_token|refresh_token/i.test(u.hash || '')) {
        u.hash = '';
        dirty = true;
      }
      if (dirty) {
        const next = u.pathname + u.search + u.hash;
        window.history.replaceState({}, document.title, next || '/');
      }
    } catch {
      /* ignore */
    }
  }

  async function completeOAuthCallback() {
    if (!isOAuthCallbackUrl()) return false;
    await loadAuthConfig();
    if (!supabaseEnabled) {
      stripOAuthParamsFromUrl();
      throw new Error('Google sign-in is not configured on the server.');
    }
    if (!(await ensureSupabaseReady())) {
      stripOAuthParamsFromUrl();
      throw new Error('Could not connect to Supabase. Refresh and try again.');
    }

    const sb = SupabaseAuth.getClient();
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('error_description') || params.get('error');
    if (oauthErr) {
      stripOAuthParamsFromUrl();
      throw new Error(decodeURIComponent(String(oauthErr).replace(/\+/g, ' ')));
    }

    const code = params.get('code');
    let session = await waitForSupabaseSession(sb, 3000);

    if (!session?.access_token && code) {
      const { data, error } = await sb.auth.exchangeCodeForSession(code);
      if (error) throw new Error(mapSupabaseError(error));
      if (data?.session) session = data.session;
    }
    if (!session?.access_token) {
      session = await waitForSupabaseSession(sb, 10000);
    }
    if (!session?.access_token) {
      stripOAuthParamsFromUrl();
      throw new Error('Session expired or invalid link. Try signing in again.');
    }

    try {
      await exchangeSupabaseSession(session.access_token);
      return true;
    } finally {
      stripOAuthParamsFromUrl();
    }
  }

  async function register(name, email, password) {
    await loadAuthConfig();
    const em = String(email || '').trim().toLowerCase();
    const combo = typeof readRegisterComboFromForm === 'function' ? readRegisterComboFromForm() : null;
    if (typeof LcAnalytics !== 'undefined') LcAnalytics.trackSignupStarted({ lang: combo?.lang, level: combo?.level, surface: 'app' });
    if (combo && typeof savePendingCombo === 'function') savePendingCombo(combo);
    storeOffers(false); // an abandoned Google attempt must not opt this person in

    if (supabaseEnabled) {
      if (!(await ensureSupabaseReady())) {
        throw new Error('Supabase auth is unavailable. Refresh the page and try again.');
      }
      await assertInviteCode(em);
      const sb = SupabaseAuth.getClient();
      const { data, error } = await sb.auth.signUp({
        email: em,
        password,
        options: {
          data: {
            full_name: String(name || '').trim(),
            free_combo_lang: combo?.lang || 'de',
            free_combo_level: combo?.level || 'B1',
            beta_invite_code: readInviteCode(),
            marketing_opt_in: offersTicked(),
          },
          emailRedirectTo: SupabaseAuth.getEmailRedirectUrl(),
        },
      });
      if (error) throw new Error(mapSupabaseError(error));
      // Confirmed address: Supabase answers 200 with no identities and sends no email.
      if (!data.session && Array.isArray(data.user?.identities) && !data.user.identities.length) {
        throw authError('email_taken');
      }
      if (data.session?.access_token) {
        await exchangeSupabaseSession(data.session.access_token);
        if (typeof LcAnalytics !== 'undefined') LcAnalytics.trackSignupCompleted({ lang: combo?.lang, level: combo?.level, surface: 'app' });
        return {};
      }
      try {
        await sb.auth.signOut();
      } catch {
        /* ignore */
      }
      return { pendingConfirmation: true, email: em };
    }

    if (localMode) return localRegister(name, email, password);
    if (!cloudEnabled && !supabaseEnabled) throw new Error('Sign-in service is temporarily unavailable. Try again in a few minutes.');

    const { res, data } = await api('auth-register', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        name,
        email: em,
        password,
        lang: combo?.lang,
        level: combo?.level,
        inviteCode: readInviteCode(),
        marketingOptIn: offersTicked(),
      }),
    });
    if (!res.ok) throw authError(data.error);
    if (data.pendingConfirmation) {
      return { pendingConfirmation: true, email: data.email || em };
    }
    if (!data.user) throw new Error('Registration failed.');
    clearGuest();
    clearLegacyToken();
    applyUser(data.user);
    await pullSync();
    const { res: meRes, data: meData } = await api('auth-me');
    if (meRes.ok) applyUser(meData.user);
    if (typeof LcAnalytics !== 'undefined') LcAnalytics.trackSignupCompleted({ lang: combo?.lang, level: combo?.level, surface: 'app' });
    return data.user;
  }

  async function login(email, password) {
    await loadAuthConfig();
    const em = String(email || '').trim().toLowerCase();

    if (localMode) return localLogin(email, password);
    if (!cloudEnabled && !supabaseEnabled) throw new Error('Sign-in service is temporarily unavailable. Try again in a few minutes.');

    // Server-side auth-login handles Netlify Blobs + Supabase (no browser → Supabase fetch).
    const { res, data } = await api('auth-login', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ email: em, password, inviteCode: readInviteCode() }),
    });
    if (!res.ok) throw authError(data.error);
    clearGuest();
    clearLegacyToken();
    applyUser(data.user);
    await pullSync();
    const { res: meRes, data: meData } = await api('auth-me');
    if (meRes.ok) applyUser(meData.user);
    return data.user;
  }

  async function signInWithGoogle() {
    await loadAuthConfig();
    if (!supabaseEnabled) {
      throw new Error('Google sign-in is not configured on the server.');
    }
    if (!(await ensureSupabaseReady())) {
      throw new Error('Could not connect to Supabase. Check your connection and try again.');
    }
    rememberInviteCode();
    storeOffers(offersTicked());
    const { error } = await SupabaseAuth.getClient().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: SupabaseAuth.getOAuthRedirectUrl(),
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) throw error;
  }

  async function resendConfirmationEmail(email) {
    await loadAuthConfig();
    const em = String(email || '').trim().toLowerCase();
    if (!em) throw new Error('Enter your email address.');
    if (!supabaseEnabled) {
      const { res, data } = await api('auth-resend-confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: em }),
      });
      if (!res.ok) throw new Error(mapAuthError(data.error));
      return { ok: true };
    }
    if (!(await ensureSupabaseReady())) {
      throw new Error('Supabase auth is unavailable. Refresh the page and try again.');
    }
    const { error } = await SupabaseAuth.getClient().auth.resend({
      type: 'signup',
      email: em,
      options: { emailRedirectTo: SupabaseAuth.getEmailRedirectUrl() },
    });
    if (error) throw new Error(mapSupabaseError(error));
    return { ok: true };
  }

  async function forgotPassword(email) {
    await loadAuthConfig();
    const em = String(email || '').trim().toLowerCase();
    if (!em) throw new Error('Enter your email address.');

    // Always ask the server: only it knows whether the password lives in Blobs
    // (reset mail via Resend) or in Supabase (GoTrue /recover). Calling Supabase
    // from here left legacy accounts with a silent 200 and no mail.
    const { res, data } = await api('auth-forgot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: em }),
    });
    if (!res.ok) throw new Error(mapAuthError(data.error) || 'Could not send reset link.');
    return data;
  }

  function restoreCachedUser() {
    try {
      const raw = localStorage.getItem('lc_user');
      if (!raw) return false;
      const cached = JSON.parse(raw);
      if (!cached?.email) return false;
      applyUser(cached);
      return true;
    } catch {
      return false;
    }
  }

  async function bootstrap() {
    await loadAuthConfig();

    if (!localMode) {
      const { res, data } = await api('auth-me');
      if (res.ok) {
        clearLegacyToken();
        clearGuest();
        applyUser(data.user);
        await pullSync();
        if (supabaseEnabled && (await ensureSupabaseReady())) setupSupabaseAuthListener();
        return true;
      }
      if (res.status === 401 && data.error === 'token_revoked') {
        handleTokenRevoked();
        return false;
      }
      if (res.status !== 401 && restoreCachedUser()) {
        if (supabaseEnabled && (await ensureSupabaseReady())) setupSupabaseAuthListener();
        return true;
      }
    }

    const legacyToken = getToken();
    if (supabaseEnabled && (await ensureSupabaseReady())) {
      setupSupabaseAuthListener();
      const { data } = await SupabaseAuth.getClient().auth.getSession();
      if (data?.session?.access_token) {
        try {
          await exchangeSupabaseSession(data.session.access_token);
          return true;
        } catch {
          if (S.user && restoreCachedUser()) return true;
        }
      }
    }

    if (legacyToken && restoreCachedUser()) {
      if (supabaseEnabled && (await ensureSupabaseReady())) setupSupabaseAuthListener();
      return true;
    }

    if (legacyToken) {
      clearLegacyToken();
      localStorage.removeItem('lc_user');
    }

    if (isGuest()) {
    applyUser({
      name: 'Guest',
      email: 'guest@lexicoil.com',
      avatar: 'G',
      plan: 'free',
      pro: false,
      guest: true,
      isAdmin: false,
    });
      return true;
    }

    if (localMode && S.user) return true;

    S.user = null;
    localStorage.removeItem('lc_user');
    return false;
  }

  function clearLocalUserData() {
    const keys = [
      'lc_user', 'lc_token', 'lc_fc', 'lc_fc_del', 'lc_hist', 'lc_saved', 'lc_saved_del',
      'lc_saved_quizzes', 'lc_saved_quizzes_del', 'lc_saved_phrases', 'lc_saved_phrases_del',
      'lc_saved_listening', 'lc_saved_listening_del', 'lc_saved_flashcard_sets', 'lc_saved_flashcard_sets_del', 'lc_goals_del',
      'lc_activity', 'lc_time', 'lc_mastery',
      'lc_burned', 'lc_goals', 'lc_active_goal', 'lc_goal', 'lc_notes', 'lc_quota', 'lc_guest', 'lc_demo',
      'lc_pref_xlat', 'lc_ui_lang', 'lc_active_sessions', 'lc_exam_progress_active',
      'lc_profiles', 'lc_active_profile', 'lc_show_beta',
    ];
    keys.forEach((k) => {try{localStorage.removeItem(k);}catch(_){}});
    clearUserStateKeys();
    try{localStorage.removeItem(OWNER_KEY);}catch(_){}
    if (typeof S !== 'undefined') {
      S.user = null;
      S.plan = 'guest';
      S.flashcards = [];
      S.history = [];
      S.savedExams = [];
      S.goals = [];
      S.notebook = { tabs: [] };
      S.activeSessionsByGoal = {};
    }
  }

  async function deleteAccount(confirmPhrase) {
    if (localMode || isGuest()) throw new Error('Sign in to delete your account.');
    const { res, data } = await api('account-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmPhrase }),
    });
    if (!res.ok) {
      const err = new Error(
        data.error === 'confirm_phrase_required'
          ? 'Type DELETE exactly to confirm.'
          : data.error === 'admin_account_protected'
            ? 'Admin accounts cannot be self-deleted.'
            : data.error || 'delete_failed',
      );
      throw err;
    }
    clearLocalUserData();
    await api('auth-logout', { method: 'POST' }).catch(() => {});
    return data;
  }

  // A 200 from PUT is not proof the server kept everything (caps, sanitize):
  // read it back and check the saved-practice/goal ids survived before the
  // local wipe. Anything missing -> archive for same-owner re-entry instead.
  async function verifySyncRoundTrip() {
    const caps = { savedQuizzes: 30, savedPhrases: 25, savedListening: 10, savedFlashcardSets: 25, goals: 50 };
    const wanted = {};
    for (const [key, cap] of Object.entries(caps)) {
      wanted[key] = (Array.isArray(S[key]) ? S[key] : []).slice(0, cap).map((e) => String(e?.id || '')).filter(Boolean);
    }
    if (!Object.values(wanted).some((ids) => ids.length)) return true;
    const { res, data } = await api('user-sync');
    if (!res.ok) return false;
    const server = data.data || {};
    return Object.entries(wanted).every(([key, ids]) => {
      const have = new Set((Array.isArray(server[key]) ? server[key] : []).map((e) => String(e?.id || '')));
      return ids.every((id) => have.has(id));
    });
  }

  async function logout() {
    // Flush first: logout wipes local state, so anything still in the
    // debounce (or failing to sync) would otherwise be destroyed.
    let synced = true;
    if (!localMode && !isGuest()) {
      try {
        synced = await Promise.race([
          (async () => (await pushSyncImmediate()) && verifySyncRoundTrip())(),
          new Promise((resolve) => setTimeout(() => resolve(false), 6000)),
        ]);
      } catch (_) { synced = false; }
      if (!synced) archiveLocalState();
    }
    _syncGeneration++;
    if (supabaseEnabled && SupabaseAuth.isReady()) {
      try {
        await SupabaseAuth.getClient().auth.signOut({ scope: 'local' });
      } catch {
        /* ignore */
      }
    }
    try {
      await api('auth-logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    clearLegacyToken();
    clearGuest();
    clearLocalUserData();
    S.user = null;
    S.plan = 'guest';
    return { synced };
  }

  function hasSession() {
    if (isGuest()) return false;
    return Boolean(S.user && S.user.email && S.user.email !== 'guest@lexicoil.com');
  }

  function mapAuthError(code) {
    const map = {
      email_taken: 'You already have an account with this email. Sign in, or use "Forgot password?".',
      bad_credentials: 'Invalid email or password.',
      email_not_confirmed: 'Please confirm your email before signing in.',
      too_many_registrations: 'Too many accounts created from this network. Try again tomorrow.',
      too_many_attempts: 'Too many attempts — wait 15 minutes.',
      invalid_fields: 'Fill all fields correctly.',
      auth_not_configured: 'Accounts are not configured on the server yet.',
      auth_service_unavailable: 'Sign-in service is temporarily unavailable. Try again in a few minutes, or use "Forgot password" to set a new password.',
      supabase_not_configured: 'Supabase is not configured on the server yet.',
      invalid_supabase_session: 'Session expired. Please sign in again.',
      token_revoked: 'Session expired. Please sign in again.',
      beta_invite_required: 'This beta is invite-only. Check your invite code and try again.',
      beta_full: 'The beta is full (50 places). Thanks for your interest.',
      beta_not_configured: 'Beta registration is not open yet. Try again later.',
    };
    return map[code] || 'Authentication failed.';
  }

  function mapSupabaseError(err) {
    const msg = String(err?.message || '');
    if (/already registered|already exists|user already registered/i.test(msg)) {
      return 'Email already registered.';
    }
    if (/invalid login credentials/i.test(msg)) return 'Invalid email or password.';
    if (/email not confirmed/i.test(msg)) {
      return 'Please confirm your email before signing in.';
    }
    return msg || 'Authentication failed.';
  }

  async function localPasswordHash(email, password) {
    const raw = `${String(email).trim().toLowerCase()}:${String(password)}`;
    if (crypto?.subtle?.digest) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    // No WebCrypto (non-secure dev context): refuse rather than store plaintext.
    throw new Error('Local accounts need a secure context.');
  }

  async function localRegister(name, email, password) {
    const u = getUsers();
    const em = email.trim().toLowerCase();
    if (u[em]) throw new Error('Email already registered.');
    u[em] = { nm: name, pwHash: await localPasswordHash(em, password), plan: 'free' };
    localStorage.setItem('lc_users', JSON.stringify(u));
    applyUser({ name, email: em, plan: 'free', pro: false, isAdmin: false, freeCombo: readRegisterComboFromForm?.() });
    if (typeof LcAnalytics !== 'undefined') LcAnalytics.trackSignupCompleted({ lang: readRegisterComboFromForm?.()?.lang, level: readRegisterComboFromForm?.()?.level, surface: 'app' });
  }

  async function localLogin(email, password) {
    const em = email.trim().toLowerCase();
    const u = getUsers();
    const rec = u[em];
    if (!rec) throw new Error('Invalid email or password.');
    const hash = await localPasswordHash(em, password);
    if (rec.pwHash) {
      if (rec.pwHash !== hash) throw new Error('Invalid email or password.');
    } else if (rec.pw === password) {
      // Legacy dev record: upgrade to a hash and drop the plaintext.
      rec.pwHash = hash;
      delete rec.pw;
      localStorage.setItem('lc_users', JSON.stringify(u));
    } else {
      throw new Error('Invalid email or password.');
    }
    applyUser({
      name: rec.nm,
      email: em,
      plan: rec.plan || 'free',
      pro: rec.plan === 'pro' || rec.plan === 'pro_max',
      isAdmin: false,
    });
  }

  return {
    checkCloudAuth,
    register,
    login,
    signInWithGoogle,
    completeOAuthCallback,
    getLastExchangeError: () => lastExchangeError,
    resendConfirmationEmail,
    forgotPassword,
    bootstrap,
    logout,
    deleteAccount,
    handleTokenRevoked,
    pushSync,
    pushSyncImmediate,
    continueAsGuest,
    clearGuest,
    isGuest,
    hasSession,
    hasToken: () => hasSession() || Boolean(getToken()),
    /** UI-only; admin mutations must still be authorized server-side. */
    isAdmin: () => {
      if (isGuest()) return false;
      if (typeof S === 'undefined' || !S.user) return false;
      const v = S.user.isAdmin;
      return v === true || v === 'true' || v === 1;
    },
    canEditContent: () => {
      if (typeof AdminAccess !== 'undefined' && AdminAccess.canEditContentFromUser) {
        return AdminAccess.canEditContentFromUser(typeof S !== 'undefined' ? S.user : null);
      }
      if (isGuest()) return false;
      if (typeof S === 'undefined' || !S.user) return false;
      if (S.user.canEditContent === true) return true;
      return Auth.isAdmin();
    },
    isFullAdmin: () => {
      if (typeof AdminAccess !== 'undefined' && AdminAccess.isFullAdminFromUser) {
        return AdminAccess.isFullAdminFromUser(typeof S !== 'undefined' ? S.user : null);
      }
      return Auth.isAdmin();
    },
    adminRole: () => {
      if (typeof S === 'undefined' || !S.user) return null;
      return S.user.adminRole || null;
    },
    authHeaders,
    apiFetch,
    isLocalMode: () => localMode,
    usesSupabase: () => supabaseEnabled,
  };
})();

if (typeof window !== 'undefined') {
  window.lcApiFetch = Auth.apiFetch;
  window.lcAuthHeaders = Auth.authHeaders;
}
