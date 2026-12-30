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
      id: String(p.teil ?? p.fieldId ?? `s${i}`), teil: p.teil, situation: p.situation, points: p.points, transcript: val(p.fieldId),
    } })).filter((x) => x.t.transcript).map((x) => ({ ...T.evaluateSpeaking(x.t, { lang, passPercent }), part: x.p }));
    if (!schreiben.length && !sprechen.length) return { ok: false, error: 'empty_submission', quotaBlocked: false };
    return { ok: true, ruleBased: true, passPercent, feedbackLevel: 'full', schreiben, sprechen, schreibenEvals: schreiben, sprechenEvals: sprechen };
  };
  window.evalSpeakingWithAI = async function (parts, isDE) {
    return (parts || []).map((p) => {
      const transcript = val(p.fieldId);
      if (transcript) return { ...T.evaluateSpeaking({ id: p.fieldId, teil: p.teil, situation: p.situation || p.task, points: p.points, transcript }, { lang: isDE ? 'de' : 'en' }), part: p };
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

  // ── Whole-text translation needs AI: the button is hidden instead of failing ──
  window.passageToolbarHtml = () => '';

  // ── Say it plainly on screen ──
  document.documentElement.classList.add('lc-beta-no-ai');
  const RULES = [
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
      if (!/AI|KI|redit/.test(n.nodeValue) || /^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode?.nodeName || '')) continue;
      const next = RULES.reduce((t, [re, to]) => t.replace(re, to), n.nodeValue);
      if (next !== n.nodeValue) n.nodeValue = next;
    }
  };
  const start = () => {
    const bar = document.createElement('div');
    bar.id = 'lcBetaBar';
    bar.setAttribute('role', 'note');
    bar.style.cssText = 'text-align:center;font-size:12px;line-height:1.5;padding:7px 14px;background:rgba(255,180,60,.14);color:var(--text)';
    bar.innerHTML = '<b>Beta</b> · Corrections are automatic, without AI, and only a guide. No credits are used.';
    document.querySelector('.app')?.prepend(bar);
    const buy = document.getElementById('udBuyCredits');
    if (buy) buy.style.display = 'none';
    clean(document.body);
    new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => {
      if (n.nodeType === 1) clean(n);
      else if (n.nodeType === 3 && n.parentNode) clean(n.parentNode);
    }))).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
