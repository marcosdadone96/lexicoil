/**
 * Beta without AI: while LcAiMode.aiLive() is false, replaces every browser function that
 * called a paid provider with the fixed rules in js/engine/offlineTutor.js. Must load last.
 * Launch with AI = AI_LIVE true in js/config/aiMode.js; nothing here runs then.
 */
(function () {
  if (typeof LcAiMode === 'undefined' || LcAiMode.aiLive()) return;
  const T = window.OfflineTutor;
  if (!T) return;
  const de = () => String((typeof S !== 'undefined' && (S.examData?.lang || S.subject)) || 'de').slice(0, 2) === 'de';
  const val = (id) => String(document.getElementById(id)?.value || '').trim();
  const signedIn = () => typeof S !== 'undefined' && S.plan !== 'guest';

  // ── Nothing costs credits; plan limits on prepared content stay as they are ──
  const FREE_IN_BETA = new Set(['writing_correction', 'speaking', 'speaking_realtime', 'grammar_coaching', 'grammar_drill', 'vocab_quiz', 'vocab_phrases', 'listening_game', 'translation']);
  const wrapGate = (name) => {
    const prev = window[name];
    if (typeof prev !== 'function') return;
    window[name] = function (action, opts) {
      return FREE_IN_BETA.has(action) && signedIn() ? true : prev.call(this, action, opts);
    };
  };
  ['requireAiCredits', 'hasAiCreditsFor', 'requireProOnlyAction'].forEach(wrapGate);
  ['canUseWritingCorrection', 'canUseVocabQuizAi', 'canUseListeningGame'].forEach((n) => { window[n] = signedIn; });
  window.aiCreditCostSuffix = () => '';
  // Reviewer N64: credits and purchase buttons were on screen in a version that uses neither.
  window.aiCreditsMeterLabel = window.aiCreditsSummaryLabel = window.aiCreditsBreakdownLabel = () => '';
  window.accountCreditsDetailRows = () => [];
  window.formatCreditCost = () => '';
  window.showCreditPackModal = window.checkAiCreditsNotify = () => {};
  const realPanel = window.accountPanelHtml;
  if (typeof realPanel === 'function') {
    window.accountPanelHtml = function () {
      const box = document.createElement('div');
      box.innerHTML = realPanel.call(this);
      box.querySelectorAll('.user-dropdown__meta-row').forEach((row) => {
        const label = row.querySelector('.user-dropdown__meta-label')?.textContent || '';
        if (/credit|^Exams this month$|^Personal (reading|listening)$|^Vocab queue/i.test(label)) row.remove();
      });
      return box.innerHTML;
    };
  }
  const realQuotaUI = window.updQuotaUI;
  window.updQuotaUI = function () {
    if (typeof realQuotaUI === 'function') realQuotaUI.call(this);
    const count = document.getElementById('quotaCount');
    const hints = document.querySelectorAll('#quotaHomeHint');
    const used=typeof getQuotaUsed==='function'?getQuotaUsed():0; const max=typeof getQuotaMax==='function'?getQuotaMax():10;
    if (count) {count.style.display='';count.textContent=`${used}/${max} used`;}
    const up=document.getElementById('upgradeBtnHome'); if(up)up.style.display='none';
    if (signedIn()) hints.forEach((hint) => { hint.textContent=`Free beta: ${Math.max(0,max-used)} of ${max} mock exams left this month across Goethe B1 and Cambridge B1. Retakes do not count.`; });
  };
  window.openCreditPackModal = () => {
    if (typeof lcToast === 'function') lcToast('This beta has no AI and needs no credits.', 'info', 5000);
  };

  // ── Writing and speaking ──
  window.evalProductionModulesWithAI = async function ({ lang, passPercent = 60, schreibenParts = [], sprechenParts = [], getSchreibenAnsFn } = {}) {
    const ans = getSchreibenAnsFn || (typeof getSchreibenAns === 'function' ? getSchreibenAns : () => '');
    const schreiben = schreibenParts.map((p, i) => ({
      id: String(p.aufgabe ?? p.teil ?? p.fieldId ?? `w${i}`), aufgabe: p.aufgabe ?? p.teil, teil: p.teil,
      task: p.instruction || p.task || p.prompt || p.taskText || '', userText: ans(p), minWords: p.minWords,
    })).filter((t) => String(t.userText || '').trim()).map((t) => T.evaluateWriting(t, { lang, passPercent }));
    const sprechen = sprechenParts.map((p, i) => ({ p, t: {
      id: String(p.teil ?? p.fieldId ?? `s${i}`), teil: p.teil, situation: p.situation, photoAlt: p.photoAlt, points: p.points, transcript: val(p.fieldId),
    } })).filter((x) => x.t.transcript).map((x) => ({ ...T.evaluateSpeaking(x.t, { lang, passPercent }), part: x.p }));
    if (!schreiben.length && !sprechen.length) return { ok: false, error: 'empty_submission', quotaBlocked: false };
    return { ok: true, ruleBased: true, passPercent, feedbackLevel: 'full', schreiben, sprechen, schreibenEvals: schreiben, sprechenEvals: sprechen };
  };
  window.evalSpeakingWithAI = async function (parts, isDE) {
    return (parts || []).map((p) => {
      const transcript = val(p.fieldId);
      if (transcript) return { ...T.evaluateSpeaking({ id: p.fieldId, teil: p.teil, situation: p.situation || p.task, photoAlt: p.photoAlt, points: p.points, transcript }, { lang: isDE ? 'de' : 'en' }), part: p };
      const hint = typeof buildOrientativeSpeakingHint === 'function' ? buildOrientativeSpeakingHint(p, '', isDE) : {};
      return { ...hint, part: p, ai: false, evaluated: false, orientative: true, score: null };
    });
  };
  window.correctWritingWithAI = async (lang, level, task, userText, opts = {}) =>
    String(userText || '').trim() ? T.evaluateWriting({ task, userText, minWords: opts.minWords }, { lang }) : null;

  // ── Exercises ──
  window.genGrammarCoaching = async (lang, level, weakTags, mistakes) => T.grammarCoaching(lang, weakTags, mistakes);
  window.generateGrammarDrillWithAI = async (opts = {}) => T.grammarDrill(opts);
  window.generateVocabPhrasesWithAI = async (list, opts = {}) => {
    const out = T.phrases(list, opts);
    if (!out.length) throw new Error('Choose at least one single word.');
    return out;
  };
  window.generateVocabQuizWithAI = async (list, opts = {}) => {
    const clean = [...new Set((list || []).map((w) => String(w || '').trim()).filter(Boolean))];
    const questions = typeof VocabQuizUtils !== 'undefined' ? VocabQuizUtils.buildFallbackVocabQuiz(clean, { ...opts, count: Math.min(opts.count || 10, clean.length) }) : [];
    if (!questions?.length) throw new Error('Choose at least four words with a translation.');
    return { questions, usedAi: false };
  };
  // Rounds without audioBase64 are read aloud by the browser's own free voice.
  window.generateListeningGameWithAI = async (list, opts = {}) => {
    const lang = opts.lang || 'de';
    const all = [...new Set(list || [])].slice(0, 6);
    if (all.length < 3) throw new Error('Choose at least three words.');
    const rounds = [0, 1, 2].map((i) => {
      const appeared = all.filter((_, k) => k % 3 !== i);
      return { roundIndex: i + 1, passage: T.phrases(appeared, { lang, count: 5 }).map((p) => p.full).join(' '), displayWords: all, appeared, absent: all.filter((w) => !appeared.includes(w)), audioBase64: null, valid: true };
    }).filter((r) => r.passage);
    return { ok: true, billed: false, usedAi: false, rounds };
  };

  // ── Oral practice ──
  window.generateOralTask = async (goal, list) => T.oralTask(goal?.subject, list);
  window.evaluateOralPractice = async function () {
    const goal = S.goals.find((g) => g.id === _oralSession.goalId);
    if (!goal || !_oralSession.task) return;
    const transcript = val('oralTranscript');
    if (transcript.length < 10) { lcToast('Record or type at least a short answer first.', 'warn'); return; }
    _oralSession.transcript = transcript;
    _oralSession.result = T.evaluateSpeaking({ transcript, situation: _oralSession.task.text, teil: 1 }, { lang: goal.subject });
    hideAll();
    renderOralPracticeResults(goal, _oralSession.result, transcript);
  };

  // ── Speaking partner: same requests, answered here with a script ──
  const sessions = new Map();
  const reply = (status, data) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
  const partner = (body) => {
    if (body.action === 'delete') { sessions.delete(body.sessionId); return reply(200, { ok: true, deleted: true }); }
    let s = sessions.get(body.sessionId);
    if (body.action === 'start') {
      const teil = Number(body.teil) || Number((String(body.fieldId || '').match(/speak_bp_(\d)/) || [])[1]) || 1;
      s = { sessionId: `local-${Date.now()}`, personaId: body.personaId, fieldId: body.fieldId, lang: body.subject, teil, turns: [], consent: true, whoStarts: 'partner' };
      sessions.set(s.sessionId, s);
    } else {
      if (!s) return reply(404, { error: 'session_not_found' });
      s.turns.push({ role: 'user', text: String(body.text || ''), at: Date.now() });
    }
    s.turns.push({ role: 'partner', text: T.partnerReply(s), at: Date.now() });
    return reply(200, { ok: true, billed: false, whoStarts: s.whoStarts, session: { ...s, turns: s.turns.slice() } });
  };
  const realFetch = window.lcFetch;
  window.lcFetch = function (url, options = {}) {
    if (/\/speaking-chat$/.test(String(url)) && options.body) return Promise.resolve(partner(JSON.parse(options.body)));
    return realFetch.call(this, url, options);
  };

  // ── Words: reviewed local dictionary first, then what the server already has saved ──
  const remoteLookup = window.fetchVocabCache;
  window.fetchVocabCache = async function (from, to, text, context, signal) {
    const D = window.BetaDictionary;
    const hit = D && String(text || '').trim().length <= 80 ? await D.lookup(from, to, text, context) : null;
    if (hit) return { found: true, translation: hit.translation, source: hit.source, entry: { ...hit, verified: true } };
    if (!['es', 'en'].includes(to)) return { found: false, reason: 'beta_language' };
    return typeof remoteLookup === 'function' ? remoteLookup.call(this, from, to, text, context, signal) : { found: false, reason: 'not_in_beta_dictionary' };
  };
  const realRenderTT = window.renderTT;
  if (typeof realRenderTT === 'function') {
    window.renderTT = function (data, ...rest) {
      const out = realRenderTT.call(this, data, ...rest);
      if (data?.source === 'wikdict') {
        document.querySelector('.vt-body')?.insertAdjacentHTML('beforeend',
          '<div style="font-size:10px;margin-top:6px;color:var(--text-muted)">Dictionary: <a class="vt-interactive" href="https://www.wikdict.com" target="_blank" rel="noopener" style="color:inherit">WikDict</a>, CC BY-SA, edited</div>');
      }
      return out;
    };
  }

  // ── Pro cannot be bought in the beta: the same window announces the AI version ──
  const comingSoon = () => {
    if (typeof lcToast === 'function') lcToast('Pro arrives with the AI version. It cannot be bought during the beta.', 'info', 6000);
  };
  window.activatePro = window.activateProMax = window.startStripeCheckout = async () => comingSoon();
  if (window.PlanPricing?.renderUpgradeModal) {
    const realRender = PlanPricing.renderUpgradeModal;
    PlanPricing.renderUpgradeModal = function () {
      realRender.call(this);
      const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
      set('upgradeModalTitle', 'Coming next: <em>LexiCoil with AI</em>');
      set('upgradeModalIntro', 'You are using the free beta. The next version adds an AI tutor, and Pro opens with it.');
      const card = document.querySelector('#upgradeModal .plan-cards');
      if (card) {
        card.innerHTML = '<div class="plan-card" style="grid-column:1/-1;text-align:left"><div class="plan-card-label">In the AI version</div><div class="plan-features">'
          + ['Writing corrected sentence by sentence, with explanations', 'A speaking partner that really answers you', 'Full-text translation in context', 'Exams built from your own vocabulary'].map((t) => '✦ ' + t).join('<br>')
          + '</div></div>';
      }
      document.querySelectorAll('#upgradeModal .upgrade-actions, #upgradeModalNote, #upgradeCreditPacksSection, #upgradeModal .upgrade-box > p.u-text-caption').forEach((el) => { el.style.display = 'none'; });
    };
  }

  // ── Whole-text translation needs AI: the button is hidden instead of failing ──
  window.passageToolbarHtml = () => '';

  // ── Say it plainly on screen ──
  document.documentElement.classList.add('lc-beta-no-ai');
  const style = document.createElement('style');
  style.textContent = '#udUpgrade,#udBuyCredits,.ai-credit-badge,.vv-pro-badge,#examConfigAiCredits,#upgradeBtnHome{display:none!important}';
  window.showQuotaExceededModal=function(err){const used=err?.used??(typeof getQuotaUsed==='function'?getQuotaUsed():10);const max=err?.max??10;const msg=document.getElementById('quotaExceededMsg');if(msg)msg.innerHTML=`You've used <b>${used}/${max}</b> mock exams this month across both B1 certifications.<br>Retake a saved exam without using quota, or wait until next month.`;document.getElementById('quotaExceededModal')?.classList.add('show');};
  document.head.appendChild(style);
  const RULES = [
    [/^AI quiz$/, 'Quiz'], [/^AI quiz /, 'Quiz '], [/Start AI quiz/g, 'Start quiz'], [/AI vocab quiz/g, 'Vocab quiz'], [/Pro · 2 credits/g, ''], [/AI writes a synonym/g, 'We show a synonym'], [/checked by AI/g, 'checked automatically'], [/AI sessions you generated are saved here — replay anytime without spending credits\./g, 'Saved practice sessions are kept here — replay anytime.'], [/AI quizzes you generated are saved here — retake anytime without spending credits\./g, 'Saved quizzes are kept here — retake anytime.'], [/Personalized exams and grammar coaching require Pro\./g, 'Personalized practice and grammar tips are included in the beta.'], [/Personalized weakness exams require Pro\./g, 'Personalized practice is included in the beta.'], [/Upgrade to Pro for line-by-line corrections and grammar points\./g, 'Line-by-line corrections arrive with the AI version.'], [/^Personalisiert nur mit Pro$/, 'Kommt mit der KI-Version'], [/^Personalized exams require Pro$/, 'Coming with the AI version'],
    [/^Upgrade$/, 'Coming soon'], [/^Upgrade to Pro$/, 'See what is coming'], [/ Upgrade to Pro for [^.]*\./g, ' Pro opens with the AI version.'], [/ and \d+ AI credits/g, ''],
    [/\bAI evaluated\b/g, 'Automatic check'], [/Orientative AI feedback/g, 'Automatic feedback'],
    [/\bWith AI partner\b/g, 'With practice partner'], [/Mit KI-Partner/g, 'Mit Übungspartner'],
    [/Schreibaufgaben mit KI \(2 Credits\)/g, 'Schreibaufgaben'], [/Mündliche Aufgaben mit KI \(2 Credits\)/g, 'Mündliche Aufgaben'],
    [/Writing tasks with AI \(2 credits\)/g, 'Writing tasks'], [/Speaking tasks with AI \(2 credits\)/g, 'Speaking tasks'],
    [/KI-Prüfer bewertet Ihre Antworten/g, 'Automatische Prüfung Ihrer Antworten'], [/AI examiner is (reviewing|scoring) your responses?/g, 'Checking your answers'],
    [/AI examiner · /g, 'Automatic check · '], [/Grammar coaching \(AI\)/g, 'Grammar tips'], [/Grammatik-Coaching \(KI\)/g, 'Grammatik-Tipps'],
    [/ · \d+ credits?\b/g, ''], [/ \(\d+ credits already used for generation\)/g, ''], [/ ?\(\d+ (AI )?[Cc]redits?\)/g, ''],
    [/KI-Korrektur läuft…/g, 'Automatische Prüfung läuft…'], [/AI correction in progress…/g, 'Automatic check in progress…'],
  ];
  const clean = (root) => {
    const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = it.nextNode(); n; n = it.nextNode()) {
      if (!/AI|KI|redit|Upgrade|Pro\b/.test(n.nodeValue) || /^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode?.nodeName || '')) continue;
      const next = RULES.reduce((t, [re, to]) => t.replace(re, to), n.nodeValue);
      if (next !== n.nodeValue) n.nodeValue = next;
    }
  };
  const start = () => {
    const bar = document.createElement('div');
    bar.id = 'lcBetaBar';
    bar.setAttribute('role', 'note');
    bar.style.cssText = 'text-align:center;font-size:12px;line-height:1.5;padding:7px 14px;background:rgba(255,180,60,.14);color:var(--text)';
    bar.innerHTML = '<b>Free beta</b> · Goethe B1 and Cambridge B1 included · Corrections are automatic, without AI, and only a guide. Pro is not on sale yet.';
    document.querySelector('.app')?.prepend(bar);
    clean(document.body);
    new MutationObserver((list) => list.forEach((m) => {
      if (m.type === 'characterData' && m.target.parentNode) clean(m.target.parentNode);
      m.addedNodes.forEach((n) => {
        if (n.nodeType === 1) clean(n);
        else if (n.nodeType === 3 && n.parentNode) clean(n.parentNode);
      });
    })).observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
