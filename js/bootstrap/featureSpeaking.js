/* Speaking evaluation with AI */
(function () {
  function countSpeakExchanges(text, isDE) {
    const re = isDE ? /^\s*Ich\s*:/gim : /^\s*Me\s*:/gim;
    return (String(text || '').match(re) || []).length;
  }

  window.buildSpeakingEvalPrompt = function (part, transcript, isDE) {
    const board = isDE ? 'Goethe-Institut' : 'Cambridge Assessment English';
    const cert = S.examData?.official?.certificate || S.level;
    return `You are a certified ${board} examiner evaluating a spoken response at level ${S.level} (${cert}).
Evaluate strictly according to the official speaking rubric.
Reply ONLY with valid JSON.

Task: ${part.situation || ''}
Points: ${(part.points || []).join('; ')}
Candidate transcript:
${transcript}

Model answer reference:
${part.modelAnswer || ''}

Return JSON:
{"criteria":[{"name":"Task Achievement","score":0-5,"comment":"..."},{"name":"Vocabulary Range","score":0-5,"comment":"..."},{"name":"Grammar Accuracy","score":0-5,"comment":"..."},{"name":"Coherence & Fluency","score":0-5,"comment":"..."}],"errors":[{"original":"...","correction":"...","type":"grammar|vocab|register|fluency","grammarCategory":"passiv|konjunktiv_ii|wortstellung|kasus|artikel|praeposition|konnektor|zeitform|adjektivdeklination|relativsatz|trennbare_verben|other (required when type=grammar)","explanation":"..."}],"grammarErrorSummary":[{"category":"...","count":0,"severity":"major|minor"}],"totalScore":0-100,"passed":true,"overallFeedback":"...","strongPoints":["..."],"improvements":["..."],"correctedVersion":"..."}
For every error with type "grammar", include grammarCategory from the closed taxonomy above. Include grammarErrorSummary aggregating grammar errors by category. Max 8 errors.`;
  };

  window.buildOrientativeSpeakingHint = function (part, speakAns, isDE) {
    if (part.minWords) {
      const words = speakAns.split(/\s+/).filter((x) => x).length;
      const min = part.minWords;
      const ok = words >= Math.round(min * 0.9);
      return {
        note: isDE
          ? `Nicht bewertet — ${words}/${min} Wörter${ok ? ' (Länge OK)' : ' (zu kurz)'}`
          : `Not scored — ${words}/${min} words${ok ? ' (length OK)' : ' (too short)'}`,
        words,
        min,
        lengthOk: ok,
      };
    }
    const exchanges = countSpeakExchanges(speakAns, isDE);
    const said = String(speakAns || '').split(/\s+/).filter(Boolean).length;
    const min = part.minExchanges || 3;
    return {
      note: isDE
        ? `Nicht bewertet — ${said ? `${said} Wörter` : 'keine Antwort'}`
        : `Not scored — ${said ? `${said} words` : 'no answer'}`,
      exchanges,
      min,
    };
  };

  window.gradeSpeakingOrientativeHint = window.buildOrientativeSpeakingHint;

  window.evalSpeakingWithAI = async function (parts, isDE) {
    const hasText = parts.some((p) => document.getElementById(p.fieldId)?.value.trim());
    if (hasText && typeof requireAiCredits === 'function' && !requireAiCredits('speaking')) {
      return parts.map((p) => ({
        ...buildOrientativeSpeakingHint(p, document.getElementById(p.fieldId)?.value.trim() || '', isDE),
        part: p,
        ai: false,
        evaluated: false,
        orientative: true,
        score: null,
      }));
    }
    const out = [];
    // One id per submission: a fixed id per field made the server treat every later attempt as
    // the first one, and refuse it for good once that first charge had been refunded.
    const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    for (const p of parts) {
      const txt = document.getElementById(p.fieldId)?.value.trim() || '';
      if (!txt) {
        out.push({
          ...buildOrientativeSpeakingHint(p, '', isDE),
          part: p,
          ai: false,
          evaluated: false,
          orientative: true,
          score: null,
        });
        continue;
      }
      try {
        const raw = await callAI(buildSpeakingEvalPrompt(p, txt, isDE), 1200, {
          aiAction: 'speaking',
          requestId: `speak-${runId}-${p.fieldId || p.teil || out.length}`,
        });
        const data = JSON.parse(raw.replace(/```json|```/g, '').trim());
        const errors =
          typeof GrammarCategories !== 'undefined' && GrammarCategories.normalizeGrammarErrors
            ? GrammarCategories.normalizeGrammarErrors(data.errors)
            : Array.isArray(data.errors)
              ? data.errors.slice(0, 8)
              : [];
        const grammarErrorSummary =
          typeof GrammarCategories !== 'undefined' && GrammarCategories.normalizeGrammarErrorSummary
            ? GrammarCategories.normalizeGrammarErrorSummary(data.grammarErrorSummary, errors)
            : data.grammarErrorSummary || [];
        out.push({
          part: p,
          ai: true,
          evaluated: true,
          score: data.totalScore || 0,
          passed: data.passed,
          criteria: data.criteria || [],
          errors,
          grammarErrorSummary,
          overallFeedback: data.overallFeedback,
          strongPoints: data.strongPoints || [],
          improvements: data.improvements || [],
          correctedVersion: data.correctedVersion,
          transcript: txt,
        });
      } catch (_) {
        const hint = buildOrientativeSpeakingHint(p, txt, isDE);
        out.push({
          ...hint,
          part: p,
          ai: false,
          evaluated: false,
          orientative: true,
          score: null,
        });
      }
    }
    return out;
  };

  window.renderSpeakingResultsHtml = function (evals, isDE) {
    if (!evals?.length) return '';
    return evals
      .map((sp) => {
        const title =
          sp.part?.teil != null
            ? `${isDE ? 'Sprechen' : 'Speaking'} — ${isDE ? 'Teil' : 'Part'} ${sp.part.teil}`
            : isDE
              ? 'Sprechen'
              : 'Speaking';
        let h = `<div class="speaking-eval-block"><h3 style="font-size:14px;margin-bottom:12px">${title}${sp.ai ? ' <span style="font-size:10px;color:var(--purple)">' + (isDE ? 'Automatisch bewertet' : 'AI evaluated') + '</span>' : sp.orientative ? ` <span style="font-size:10px;color:var(--text-muted)">${isDE ? 'Nicht bewertet' : 'Not scored'}</span>` : ''}</h3>`;
        if (sp.criteria?.length) {
          sp.criteria.forEach((c) => {
            const pct = Math.round(((c.score || 0) / 5) * 100);
            h += `<div class="speak-crit-row"><span style="min-width:130px;font-weight:600">${esc(c.name)}</span><div class="speak-crit-bar"><div class="speak-crit-fill" style="width:${pct}%"></div></div><span style="font-family:'DM Mono',monospace;font-size:12px">${c.score || 0}/5</span></div><p style="font-size:11px;color:var(--text-muted);margin:-4px 0 10px 0">${esc(c.comment || '')}</p>`;
          });
        } else if (sp.note) {
          h += `<p style="font-size:13px;color:var(--text-secondary)">${esc(sp.note)}</p>`;
        }
        if (sp.overallFeedback) h += `<p style="font-size:13px;color:var(--text-secondary);margin-top:8px">${esc(sp.overallFeedback)}</p>`;
        if (sp.strongPoints?.length) {
          h += `<p style="font-size:11px;font-weight:700;color:var(--green);margin-top:10px">${isDE ? 'Das ist gut' : 'Strengths'}</p><ul style="font-size:12px;color:var(--text-secondary);padding-left:18px;margin:4px 0 10px">${sp.strongPoints.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;
        }
        if (sp.improvements?.length) {
          h += `<p style="font-size:11px;font-weight:700;color:var(--orange);margin-top:4px">${isDE ? 'Das können Sie verbessern' : 'Improvements'}</p><ul style="font-size:12px;color:var(--text-secondary);padding-left:18px;margin:4px 0 10px">${sp.improvements.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;
        }
        if (sp.correctedVersion && sp.transcript) {
          h += `<p style="font-size:11px;font-weight:700;color:var(--text-muted);margin-top:8px;text-transform:uppercase;letter-spacing:.06em">${isDE ? 'Korrigierte Version' : 'Corrected version'}</p><div class="corr-diff readable-text" style="font-size:13px;line-height:1.7">${highlightCorrectedDiff(sp.transcript, sp.correctedVersion)}</div>`;
        } else if (sp.correctedVersion) {
          h += `<p style="font-size:11px;font-weight:700;color:var(--text-muted);margin-top:8px">${isDE ? 'Korrigierte Version' : 'Corrected version'}</p><div class="readable-text" style="font-size:13px">${esc(sp.correctedVersion)}</div>`;
        }
        h += '</div>';
        return h;
      })
      .join('');
  };

  window.highlightCorrectedDiff = function (original, corrected) {
    // Longest common subsequence, case-sensitive: "umwelt" → "Umwelt" is a correction too, and
    // one inserted word must not mark everything after it. Line breaks are kept.
    const o = String(original || '').split(/\s+/).filter(Boolean);
    const parts = String(corrected || '').split(/(\s+)/);
    const c = parts.filter((p) => p.trim());
    const len = Array.from({ length: o.length + 1 }, () => new Uint16Array(c.length + 1));
    for (let i = o.length - 1; i >= 0; i--) {
      for (let j = c.length - 1; j >= 0; j--) len[i][j] = o[i] === c[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    }
    const kept = new Set();
    for (let i = 0, j = 0; i < o.length && j < c.length;) {
      if (o[i] === c[j]) { kept.add(j); i++; j++; } else if (len[i + 1][j] >= len[i][j + 1]) i++; else j++;
    }
    let k = -1;
    return parts.map((p) => {
      if (!p.trim()) return p.includes('\n') ? '<br>' : p;
      k++;
      return kept.has(k) ? esc(p) : `<mark>${esc(p)}</mark>`;
    }).join('');
  };
})();
