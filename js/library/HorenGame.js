/**
 * HorenGame — listening mini-game for the "too few words / library can't satisfy"
 * case (the fallback when VocabBatching.shouldUseGame(...) is true).
 *
 * Mechanic: the player hears a RANDOM SUBSET of their target words (TTS, played
 * twice like a real Hören). Then they mark which words they heard. Scoring tells
 * them which words appeared and, crucially, "cuáles faltan" (which were absent).
 *
 * Cost: uses ONLY word-level TTS, which is tiny and cached server-side
 * (fetchTtsAudio → generateTtsAudio). If TTS is unavailable it falls back to the
 * browser's free speechSynthesis. No AI text generation. No persistent storage.
 *
 * Two layers:
 *   - Pure logic: buildRound / scoreRound (testable in Node, no DOM).
 *   - UI: mount(container, config, handlers) (browser only, guarded).
 */
const HorenGame = (() => {
  // ---------- pure logic ----------

  function uniq(words) {
    return [...new Set((words || []).map((w) => String(w || '').trim()).filter(Boolean))];
  }

  function shuffle(arr, rng) {
    const r = rng || Math.random;
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /**
   * Build one round.
   * @returns { id, lang, targets, played[], absent[], sequence[] } or null if too few words.
   */
  function buildRound(words, opts = {}) {
    const targets = uniq(words);
    if (targets.length < 2) return null; // need at least one played + one absent
    const rng = opts.rng || Math.random;
    const ratio = typeof opts.playRatio === 'number' ? opts.playRatio : 0.6;
    const n = targets.length;
    // play between 1 and n-1 words, so there's always at least one "missing".
    let k = Math.round(ratio * n);
    k = Math.max(1, Math.min(n - 1, k));
    const order = shuffle(targets, rng);
    const played = order.slice(0, k);
    const absent = order.slice(k);
    return {
      id: 'hg_' + Date.now().toString(36) + '_' + Math.floor((rng() * 1e6)).toString(36),
      lang: opts.lang || 'de',
      targets,
      played,
      absent,
      sequence: shuffle(played, rng), // play order
    };
  }

  /**
   * Score the player's selections against a round.
   * @param selected words the player marked as "heard".
   */
  function scoreRound(round, selected) {
    const sel = new Set(uniq(selected));
    const playedSet = new Set(round.played);
    const detail = round.targets.map((w) => {
      const wasPlayed = playedSet.has(w);
      const marked = sel.has(w);
      let kind;
      if (wasPlayed && marked) kind = 'hit'; // correctly heard
      else if (wasPlayed && !marked) kind = 'missed'; // played but not marked
      else if (!wasPlayed && marked) kind = 'falseAlarm'; // marked but absent
      else kind = 'correctReject'; // absent and not marked
      return { word: w, wasPlayed, marked, correct: wasPlayed === marked, kind };
    });
    const correct = detail.filter((d) => d.correct).length;
    return {
      total: round.targets.length,
      correct,
      ratio: round.targets.length ? correct / round.targets.length : 0,
      heard: round.played, // appeared in the clip
      missing: round.absent, // "cuáles faltan"
      missedByUser: detail.filter((d) => d.kind === 'missed').map((d) => d.word),
      falseAlarms: detail.filter((d) => d.kind === 'falseAlarm').map((d) => d.word),
      detail,
    };
  }

  // ---------- audio ----------

  function voiceFor(lang) {
    if (typeof ttsVoiceForLang !== 'undefined') return ttsVoiceForLang(lang);
    const l = String(lang || 'de').slice(0, 2).toLowerCase();
    return l === 'es' ? 'es-ES' : l === 'en' ? 'en-GB' : 'de-DE';
  }

  function g(name) {
    if (typeof window !== 'undefined' && typeof window[name] === 'function') return window[name];
    try {
      // eslint-disable-next-line no-eval
      const fn = eval(name);
      return typeof fn === 'function' ? fn : null;
    } catch (_) {
      return null;
    }
  }

  function playBase64(audioBase64, mime) {
    return new Promise((resolve) => {
      try {
        const audio = new Audio(`data:${mime || 'audio/mpeg'};base64,${audioBase64}`);
        if (typeof configureAudioElement === 'function') configureAudioElement(audio);
        else {
          audio.setAttribute('playsinline', '');
          audio.setAttribute('webkit-playsinline', '');
        }
        let started = false;
        audio.onplaying = () => { started = true; };
        audio.onended = () => resolve(started);
        audio.onerror = () => resolve(false);
        audio.play().then(() => { started = true; }).catch(() => resolve(false));
      } catch (_) {
        resolve(false);
      }
    });
  }

  function speak(text, lang) {
    return new Promise((resolve) => {
      try {
        if (typeof window === 'undefined' || !window.speechSynthesis) return resolve(false);
        const voice = typeof bestBrowserVoice === 'function' ? bestBrowserVoice(lang) : null;
        if (!voice) return resolve(false);
        const u = new SpeechSynthesisUtterance(String(text));
        u.lang = voiceFor(lang);
        u.voice = voice;
        u.rate = 0.95;
        let started = false;
        u.onstart = () => { started = true; };
        u.onend = () => resolve(started);
        u.onerror = () => resolve(false);
        window.speechSynthesis.speak(u);
      } catch (_) {
        resolve(false);
      }
    });
  }

  /** Play a single word: cached TTS → generated TTS → browser voice. */
  async function playWord(word, lang) {
    const voice = voiceFor(lang);
    const fetchTts = g('fetchTtsAudio');
    if (fetchTts) {
      try {
        const cached = await fetchTts(word, voice, lang);
        if (cached && cached.audioBase64) return playBase64(cached.audioBase64, cached.mime);
      } catch (_) {
        /* fall through */
      }
    }
    const genTts = g('generateTtsAudio');
    if (genTts) {
      try {
        const gen = await genTts(word, voice, lang);
        if (gen && gen.audioBase64) return playBase64(gen.audioBase64, gen.mime);
      } catch (_) {
        /* fall through */
      }
    }
    return speak(word, lang);
  }

  // ---------- UI ----------

  const STR = {
    es: {
      title: 'Juego de escucha',
      intro: 'Escucharás algunas de tus palabras (dos veces, como en el examen). Marca las que oigas.',
      play: '▶ Reproducir',
      replay: '▶ Repetir (1 vez más)',
      playing: 'Reproduciendo…',
      check: 'Comprobar',
      again: 'Otra ronda',
      pickPrompt: '¿Qué palabras has oído?',
      heard: 'Aparecieron',
      missing: 'No aparecían (las que faltaban)',
      score: (c, t) => `Acertaste ${c} de ${t}`,
      tooFew: 'Necesitas al menos 2 palabras para jugar.',
    },
    en: {
      title: 'Listening game',
      intro: "You'll hear some of your words (twice, like the exam). Tick the ones you hear.",
      play: '▶ Play',
      replay: '▶ Play again (1 left)',
      playing: 'Playing…',
      check: 'Check',
      again: 'New round',
      pickPrompt: 'Which words did you hear?',
      heard: 'Appeared',
      missing: 'Were absent (the missing ones)',
      score: (c, t) => `You got ${c} of ${t}`,
      tooFew: 'You need at least 2 words to play.',
    },
  };

  function t(lang) {
    if (typeof listeningGameStrings === 'function') return listeningGameStrings(lang);
    return String(lang || '').startsWith('es') ? STR.es : STR.en;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /**
   * Mount the game into a container element.
   * @param container DOM element (the screen/panel to fill)
   * @param config { words: string[], lang: 'de'|'en'|'es', level?, uiLang?: 'es'|'en' }
   * @param handlers { onComplete?(result, round), onExit?() }
   */
  /**
   * Monologue listening game — AI passage + morphological word spotting.
   */
  function mountMonologue(container, config = {}, handlers = {}) {
    if (!container || typeof document === 'undefined') return null;
    const lang = config.lang || 'de';
    const ui = t(config.uiLang || (typeof resolveVocabUiLang === 'function' ? resolveVocabUiLang() : lang === 'es' ? 'es' : 'en'));
    const round = config.round || {
      passage: config.passage,
      displayWords: config.displayWords || [],
      appeared: config.appeared || [],
      absent: config.absent || [],
      topic: config.topic || null,
      audioBase64: config.audioBase64 || null,
      audioMime: config.audioMime || 'audio/mpeg',
    };
    const selected = new Set();
    let playsLeft = 2;
    let busy = false;
    let token = 0;

    const scoreFn =
      typeof ListeningGameUtils !== 'undefined' && ListeningGameUtils.scoreListeningRound
        ? ListeningGameUtils.scoreListeningRound
        : scoreRound;

    if (!round.displayWords || round.displayWords.length < 2) {
      container.innerHTML = `<div class="hg-wrap"><h3>${esc(ui.title)}</h3><p class="hg-muted">${esc(ui.tooFew)}</p></div>`;
      return { destroy() { token++; } };
    }

    async function playPassage() {
      if (busy || playsLeft <= 0) return;
      busy = true;
      const myToken = ++token;
      render('play');
      const played = await playPassageAudio(round, lang);
      if (myToken !== token) return;
      if (played) playsLeft--;
      busy = false;
      render('play');
    }

    function render(phase, result) {
      const chips = round.displayWords
        .map((w) => {
          const on = selected.has(w);
          let cls = 'hg-chip';
          if (phase === 'result') {
            const d = result.detail.find((x) => x.word === w);
            cls += d.wasPlayed ? ' hg-was-played' : ' hg-was-absent';
            if (!d.correct) cls += ' hg-wrong';
          } else if (on) cls += ' hg-on';
          const label =
            typeof fcWordDisplayHtml === 'function' && config.pool
              ? (() => {
                  const fc = config.pool.find((f) => String(f.word || '').trim() === w);
                  return fc ? fcWordDisplayHtml(fc, lang) : esc(w);
                })()
              : esc(w);
          return `<button type="button" class="${cls}" data-w="${esc(w)}"${phase === 'result' ? ' disabled' : ''}>${label}</button>`;
        })
        .join('');

      let actions;
      if (phase === 'play') {
        const label = playsLeft === 2 ? ui.play : ui.replay;
        actions = `<button type="button" class="hg-btn hg-primary" data-act="play"${busy || playsLeft <= 0 ? ' disabled' : ''}>${busy ? esc(ui.playing) : esc(label)}</button>
          <button type="button" class="hg-btn" data-act="check"${selected.size ? '' : ' disabled'}>${esc(ui.check)}</button>`;
      } else {
        const exitLbl =
          typeof config.onSessionAdvance === 'function'
            ? config.sessionAdvanceLabel || 'Next round →'
            : ui.again;
        actions = `<button type="button" class="hg-btn hg-primary" data-act="exit">${esc(exitLbl)}</button>`;
      }

      const topicHtml = round.topic
        ? `<p class="hg-topic">${esc(round.topic)}</p>`
        : '';
      const passageHtml =
        phase === 'result' && round.passage
          ? `<details class="hg-passage-details"><summary>${esc(ui.transcript || 'Transcript')}</summary><p class="hg-passage">${esc(round.passage)}</p></details>`
          : '';

      let resultHtml = '';
      if (phase === 'result') {
        const heard = result.heard.map((w) => `<span class="hg-pill hg-pill-yes">${esc(w)}</span>`).join('') || '—';
        const missing = result.missing.map((w) => `<span class="hg-pill hg-pill-no">${esc(w)}</span>`).join('') || '—';
        resultHtml = `<div class="hg-result">
            <p class="hg-score">${esc(ui.score(result.correct, result.total))}</p>
            <p class="hg-lbl">${esc(ui.heard)}</p><div class="hg-pills">${heard}</div>
            <p class="hg-lbl">${esc(ui.missing)}</p><div class="hg-pills">${missing}</div>
          </div>`;
      }

      const intro = ui.intro || (lang === 'es'
          ? 'Escucha un monólogo corto (dos veces). Marca las palabras de tu lista que oigas — pueden aparecer en otra forma.'
          : "Listen to a short monologue (twice). Tick the words from your list you hear — they may appear in a different form.");

      container.innerHTML = `
        <div class="hg-wrap hg-wrap--mono">
          <h3>${esc(ui.title)}</h3>
          ${config.sessionLabel ? `<p class="hg-round-lbl">${esc(config.sessionLabel)}</p>` : ''}
          <p class="hg-muted">${esc(intro)}</p>
          ${topicHtml}
          <p class="hg-prompt">${esc(ui.pickPrompt)}</p>
          <div class="hg-chips">${chips}</div>
          <div class="hg-actions">${actions}</div>
          ${resultHtml}
          ${passageHtml}
        </div>`;
      injectStylesOnce();
      wire(phase, result);
    }

    function wire(phase) {
      container.querySelectorAll('.hg-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (phase !== 'play') return;
          const w = btn.getAttribute('data-w');
          if (selected.has(w)) selected.delete(w);
          else selected.add(w);
          render('play');
        });
      });
      container.querySelector('[data-act="play"]')?.addEventListener('click', () => playPassage());
      container.querySelector('[data-act="check"]')?.addEventListener('click', () => {
        const result = scoreFn(round, [...selected]);
        render('result', result);
        if (typeof handlers.onComplete === 'function') {
          try {
            handlers.onComplete(result, round);
          } catch (_) {}
        }
      });
      container.querySelector('[data-act="exit"]')?.addEventListener('click', () => {
        if (typeof config.onSessionAdvance === 'function') {
          config.onSessionAdvance();
        } else if (typeof handlers.onExit === 'function') handlers.onExit();
      });
    }

    render('play');
    return {
      destroy() {
        token++;
        if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
      },
    };
  }

  async function playPassageAudio(round, lang) {
    if (round.audioBase64) {
      const ok = await playBase64(round.audioBase64, round.audioMime || 'audio/mpeg');
      if (ok) return true;
    }
    const passage = String(round.passage || '').trim();
    if (!passage) return false;
    const voice = voiceFor(lang);
    const fetchTts = g('fetchTtsAudio');
    if (fetchTts) {
      try {
        const cached = await fetchTts(passage, voice, lang);
        if (cached && cached.audioBase64) return playBase64(cached.audioBase64, cached.mime);
      } catch (_) {}
    }
    const genTts = g('generateTtsAudio');
    if (genTts) {
      try {
        const gen = await genTts(passage, voice, lang);
        if (gen && gen.audioBase64) return playBase64(gen.audioBase64, gen.mime);
      } catch (_) {}
    }
    return speak(passage, lang);
  }

  function mountWordList(container, config = {}, handlers = {}) {
    if (!container || typeof document === 'undefined') return null;
    const lang = config.lang || 'de';
    const ui = t(config.uiLang || (typeof resolveVocabUiLang === 'function' ? resolveVocabUiLang() : lang === 'es' ? 'es' : 'en'));
    const selected = new Set();
    let round = buildRound(config.words, { lang });
    let playsLeft = 2;
    let busy = false;
    let token = 0;

    if (!round) {
      container.innerHTML = `<div class="hg-wrap"><h3>${esc(ui.title)}</h3><p class="hg-muted">${esc(ui.tooFew)}</p></div>`;
      return { destroy() { token++; } };
    }

    function render(phase, result) {
      const chips = round.targets
        .map((w) => {
          const on = selected.has(w);
          let cls = 'hg-chip';
          if (phase === 'result') {
            const d = result.detail.find((x) => x.word === w);
            cls += d.wasPlayed ? ' hg-was-played' : ' hg-was-absent';
            if (!d.correct) cls += ' hg-wrong';
          } else if (on) cls += ' hg-on';
          return `<button type="button" class="${cls}" data-w="${esc(w)}"${phase === 'result' ? ' disabled' : ''}>${esc(w)}</button>`;
        })
        .join('');

      let actions;
      if (phase === 'play') {
        const label = playsLeft === 2 ? ui.play : ui.replay;
        actions = `<button type="button" class="hg-btn hg-primary" data-act="play"${busy ? ' disabled' : ''}>${busy ? esc(ui.playing) : esc(label)}</button>
          <button type="button" class="hg-btn" data-act="check"${selected.size ? '' : ' disabled'}>${esc(ui.check)}</button>`;
      } else {
        const againLbl =
          typeof config.onSessionAdvance === 'function'
            ? config.sessionAdvanceLabel || 'Next round →'
            : ui.again;
        actions = `<button type="button" class="hg-btn hg-primary" data-act="again">${esc(againLbl)}</button>`;
      }

      let resultHtml = '';
      if (phase === 'result') {
        const heard = result.heard.map((w) => `<span class="hg-pill hg-pill-yes">${esc(w)}</span>`).join('') || '—';
        const missing = result.missing.map((w) => `<span class="hg-pill hg-pill-no">${esc(w)}</span>`).join('') || '—';
        resultHtml = `<div class="hg-result">
            <p class="hg-score">${esc(ui.score(result.correct, result.total))}</p>
            <p class="hg-lbl">${esc(ui.heard)}</p><div class="hg-pills">${heard}</div>
            <p class="hg-lbl">${esc(ui.missing)}</p><div class="hg-pills">${missing}</div>
          </div>`;
      }

      container.innerHTML = `
        <div class="hg-wrap">
          <h3>${esc(ui.title)}</h3>
          ${config.sessionLabel ? `<p class="hg-round-lbl">${esc(config.sessionLabel)}</p>` : ''}
          <p class="hg-muted">${esc(ui.intro)}</p>
          <p class="hg-prompt">${esc(ui.pickPrompt)}</p>
          <div class="hg-chips">${chips}</div>
          <div class="hg-actions">${actions}</div>
          ${resultHtml}
        </div>`;
      injectStylesOnce();
      wire(phase, result);
    }

    function wire(phase) {
      container.querySelectorAll('.hg-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (phase !== 'play') return;
          const w = btn.getAttribute('data-w');
          if (selected.has(w)) selected.delete(w);
          else selected.add(w);
          render('play');
        });
      });
      const act = (name) => container.querySelector(`[data-act="${name}"]`);
      act('play')?.addEventListener('click', onPlay);
      act('check')?.addEventListener('click', onCheck);
      act('again')?.addEventListener('click', onAgain);
    }

    async function onPlay() {
      if (busy || playsLeft <= 0) return;
      busy = true;
      const myToken = ++token;
      render('play');
      for (const w of round.sequence) {
        if (myToken !== token) return; // destroyed / new round
        await playWord(w, lang);
        await new Promise((r) => setTimeout(r, 450)); // gap between words
      }
      if (myToken !== token) return;
      playsLeft--;
      busy = false;
      render('play');
    }

    function onCheck() {
      const result = scoreRound(round, [...selected]);
      render('result', result);
      if (typeof handlers.onComplete === 'function') {
        try {
          handlers.onComplete(result, round);
        } catch (_) {
          /* ignore */
        }
      }
    }

    function onAgain() {
      if (typeof config.onSessionAdvance === 'function') {
        config.onSessionAdvance();
        return;
      }
      selected.clear();
      playsLeft = 2;
      busy = false;
      round = buildRound(config.words, { lang });
      if (!round) {
        container.innerHTML = `<div class="hg-wrap"><h3>${esc(ui.title)}</h3><p class="hg-muted">${esc(ui.tooFew)}</p></div>`;
        return;
      }
      render('play');
    }

    render('play');
    return {
      destroy() {
        token++;
        if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
      },
    };
  }

  /** Several word-list rounds (TTS clips per word) — no AI monologue required. */
  function mountSession(container, config = {}, handlers = {}) {
    if (!container || typeof document === 'undefined') return null;
    const total = Math.min(3, Math.max(1, Number(config.sessionRounds) || 3));
    let roundIdx = 0;
    let aggCorrect = 0;
    let aggTotal = 0;
    let inner = null;
    let destroyed = false;

    function teardown() {
      if (inner?.destroy) inner.destroy();
      inner = null;
    }

    function mountNext() {
      if (destroyed) return;
      teardown();
      if (roundIdx >= total) {
        const ui = t(
          config.uiLang ||
            (typeof resolveVocabUiLang === 'function' ? resolveVocabUiLang() : 'en'),
        );
        container.innerHTML = `<div class="hg-wrap"><p class="hg-score">${esc(ui.score(aggCorrect, aggTotal))} · ${total} rounds</p><button type="button" class="hg-btn hg-primary" data-act="done">${esc(ui.again)}</button></div>`;
        injectStylesOnce();
        container.querySelector('[data-act="done"]')?.addEventListener('click', () => {
          if (typeof handlers.onExit === 'function') handlers.onExit();
        });
        return;
      }
      roundIdx += 1;
      inner = mountWordList(
        container,
        {
          ...config,
          sessionLabel: `Round ${roundIdx}/${total}`,
          sessionAdvanceLabel: roundIdx >= total ? 'See summary →' : `Next round (${roundIdx + 1}/${total}) →`,
          onSessionAdvance: () => mountNext(),
        },
        {
          onComplete(result) {
            aggCorrect += result.correct;
            aggTotal += result.total;
            if (typeof handlers.onComplete === 'function') {
              try {
                handlers.onComplete(result, { sessionRound: roundIdx, sessionTotal: total });
              } catch (_) {}
            }
          },
          onExit: handlers.onExit,
        },
      );
    }

    mountNext();
    return {
      destroy() {
        destroyed = true;
        teardown();
      },
    };
  }

  /** AI multi-round session — each round is a short synthesized passage clip. */
  function mountAiSession(container, config = {}, handlers = {}) {
    if (!container || typeof document === 'undefined') return null;
    const rounds = Array.isArray(config.rounds) ? config.rounds : [];
    if (!rounds.length) {
      return mountSession(container, config, handlers);
    }
    let idx = 0;
    let inner = null;
    let destroyed = false;

    function teardown() {
      if (inner?.destroy) inner.destroy();
      inner = null;
    }

    function mountOne() {
      if (destroyed) return;
      teardown();
      if (idx >= rounds.length) {
        const ui = t(
          config.uiLang ||
            (typeof resolveVocabUiLang === 'function' ? resolveVocabUiLang() : 'en'),
        );
        container.innerHTML = `<div class="hg-wrap"><p class="hg-score">Session complete</p><p class="hg-muted">${rounds.length} AI listening round${rounds.length === 1 ? '' : 's'} finished.</p><button type="button" class="hg-btn hg-primary" data-act="done">${esc(ui.again)}</button></div>`;
        injectStylesOnce();
        container.querySelector('[data-act="done"]')?.addEventListener('click', () => {
          if (typeof handlers.onExit === 'function') handlers.onExit();
        });
        return;
      }
      const r = rounds[idx];
      const roundNum = idx + 1;
      idx += 1;
      const isLast = idx >= rounds.length;
      inner = mountMonologue(
        container,
        {
          ...config,
          passage: r.passage,
          displayWords: r.displayWords,
          appeared: r.appeared,
          absent: r.absent,
          audioBase64: r.audioBase64,
          audioMime: r.audioMime,
          sessionLabel: `AI round ${roundNum}/${rounds.length}`,
          sessionAdvanceLabel: isLast ? 'Finish session →' : `Next AI round (${roundNum + 1}/${rounds.length}) →`,
          onSessionAdvance: isLast
            ? () => mountOne()
            : () => mountOne(),
        },
        {
          onComplete(result, round) {
            if (typeof handlers.onComplete === 'function') {
              try {
                handlers.onComplete(result, round);
              } catch (_) {}
            }
          },
          onExit: handlers.onExit,
        },
      );
    }

    mountOne();
    return {
      destroy() {
        destroyed = true;
        teardown();
      },
    };
  }

  function injectStylesOnce() {
    if (typeof document === 'undefined' || document.getElementById('hg-styles')) return;
    const css = `
      .hg-wrap{max-width:560px;margin:0 auto;text-align:center}
      .hg-muted{color:var(--text-muted,#888);font-size:13px;margin:.25rem 0 1rem}
      .hg-prompt{font-weight:600;margin:.5rem 0}
      .hg-chips,.hg-pills{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:.5rem 0}
      .hg-chip{padding:8px 14px;border-radius:999px;border:1px solid var(--border,#3a3a3a);background:transparent;color:inherit;cursor:pointer;font-size:14px}
      .hg-chip.hg-on{background:var(--blue-bg,rgba(93,184,232,.18));border-color:var(--accent,#5db8e8)}
      .hg-chip.hg-was-played{background:rgba(80,200,120,.18);border-color:#50c878}
      .hg-chip.hg-was-absent{opacity:.55}
      .hg-chip.hg-wrong{outline:2px solid #e2685d}
      .hg-actions{display:flex;gap:10px;justify-content:center;margin-top:1rem}
      .hg-btn{padding:9px 18px;border-radius:10px;border:1px solid var(--border,#3a3a3a);background:transparent;color:inherit;cursor:pointer;font-size:14px}
      .hg-btn[disabled]{opacity:.45;cursor:default}
      .hg-primary{background:var(--accent,#5db8e8);border-color:var(--accent,#5db8e8);color:#04243a}
      .hg-result{margin-top:1.25rem;text-align:center}
      .hg-score{font-size:18px;font-weight:700;margin:.25rem 0 1rem}
      .hg-lbl{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted,#888);margin:.75rem 0 .25rem}
      .hg-pill{padding:5px 12px;border-radius:999px;font-size:13px}
      .hg-pill-yes{background:rgba(80,200,120,.18);color:#50c878}
      .hg-pill-no{background:rgba(226,104,93,.16);color:#e2685d}
      .hg-topic{font-size:12px;font-weight:700;color:var(--brand,var(--purple));margin:0 0 8px}
      .hg-round-lbl{font-size:12px;font-weight:700;color:var(--brand,var(--purple));margin:0 0 6px}
      .hg-passage-details{margin-top:1rem;text-align:left;font-size:13px}
      .hg-passage{color:var(--text-secondary);line-height:1.5;margin:.5rem 0 0}`;
    const el = document.createElement('style');
    el.id = 'hg-styles';
    el.textContent = css;
    document.head.appendChild(el);
  }

  function mount(container, config = {}, handlers = {}) {
    if (config.rounds && config.rounds.length && (config.aiSession || config.mode === 'ai')) {
      return mountAiSession(container, config, handlers);
    }
    if (config.sessionMode || config.sessionRounds) {
      return mountSession(container, config, handlers);
    }
    if (config.passage || config.round || (config.displayWords && config.displayWords.length)) {
      return mountMonologue(container, config, handlers);
    }
    return mountWordList(container, config, handlers);
  }

  return { buildRound, scoreRound, playWord, mount, mountMonologue, mountWordList, mountSession, mountAiSession };
})();

if (typeof window !== 'undefined') window.HorenGame = HorenGame;
if (typeof module !== 'undefined') module.exports = HorenGame;
