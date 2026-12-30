/**
 * ServedContentGate — final fail-closed gate for exams actually served to users.
 *
 * Deterministic/offline only: structure, material, references, answer keys,
 * placeholders/internal keys, speaking material. It cannot prove a key is
 * semantically correct; that still needs human/AI audit (see quarantine report).
 * UMD: browser global + Node require, so CI and runtime share one rule set.
 */
(function (global) {
  'use strict';

  var EXPECTED_PARTS = {
    'de:B1': { lesen: 5, horen: 4, schreiben: 3, sprechen: 3 },
    'en:B1': { lesen: 6, horen: 4, schreiben: 2, sprechen: 4 },
  };
  var MODULES = ['lesen', 'horen', 'schreiben', 'sprechen'];
  var PLACEHOLDER_RE = /\{\{[^}]*\}\}|\bTODO\b|\bLorem ipsum\b|\bplaceholder\b|Option [A-D]\b|Text here|Question here/i;
  var INTERNAL_KEY_RE = /\b(?:speak|sprechen|speaking|write|schreiben)_bp_\d+\b|\b(?:speaking|sprechen|schreiben|writing)_(?:task|part|teil)_\d+\b/i;

  function str(v) { return v == null ? '' : String(v); }
  function norm(v) { return str(v).trim().toLowerCase().replace(/\s+/g, ' '); }

  /** Stable fingerprint of the served bundle; any content change changes it. */
  function contentHash(exam) {
    var s;
    try { s = JSON.stringify(exam); } catch (_) { s = str(exam); }
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return ('0000000' + h1.toString(16)).slice(-8) + ('0000000' + h2.toString(16)).slice(-8);
  }

  function partQuestions(part) {
    var qs = [];
    (part.questions || []).forEach(function (q) { qs.push(q); });
    (part.items || []).forEach(function (q) { qs.push(q); });
    if (!qs.length) {
      (part.segments || []).forEach(function (seg) {
        (seg.questions || []).forEach(function (q) { qs.push(q); });
      });
    }
    return qs;
  }

  function materialText(part) {
    var bits = [part.text, part.transcript, part.task, part.situation, part.instruction];
    (part.passages || []).forEach(function (p) { bits.push(p && (p.text || p.title)); });
    (part.ads || []).forEach(function (a) {
      bits.push(a && (a.text || a.title || a.headline || a.body));
    });
    (part.segments || []).forEach(function (s) { bits.push(s && (s.transcript || s.text)); });
    return bits.filter(Boolean).join('\n').trim();
  }

  function optionTexts(q) {
    return (q.options || []).map(function (o) {
      if (o && typeof o === 'object') return str(o.text || o.label || o.value || o.id);
      return str(o);
    });
  }

  function correctMatchesOptions(q) {
    var correct = norm(q.correct != null ? q.correct : q.correctAnswer);
    if (!correct) return false;
    if (correct === 'rubric') return true;
    var opts = optionTexts(q);
    if (!opts.length) return true; // open/gap/matching handled by caller rules
    for (var i = 0; i < opts.length; i++) {
      var o = norm(opts[i]).replace(/^[a-h][).:\-]\s*/, '');
      if (correct === o) return true;
      if (correct.length === 1 && correct === 'abcdefgh'[i]) return true;
      if (/^\d+$/.test(correct) && Number(correct) === i) return true;
    }
    return false;
  }

  var STOP = {};
  ('the a an and or of to in is are was were what which who when where why how does do did ' +
   'ich sie er es und oder der die das den dem ein eine einen einem ist sind war waren was wer ' +
   'wo wann warum wie nicht auch mit für von zu im am an auf möchte möchten sucht suchen')
    .split(' ').forEach(function (w) { STOP[w] = true; });

  function contentWords(s) {
    var out = {};
    (str(s).toLowerCase().match(/[a-zà-öø-ÿäöüß]{4,}/g) || []).forEach(function (w) {
      if (!STOP[w]) out[w] = true;
    });
    return out;
  }

  function overlapCount(a, b) {
    var n = 0;
    Object.keys(a).forEach(function (w) { if (b[w]) n++; });
    return n;
  }

  function visibleStrings(part, q) {
    var out = [];
    if (part) out.push(part.title, part.instruction, part.situation, part.task);
    if (q) {
      out.push(q.question, q.signText, q.statement);
      optionTexts(q).forEach(function (t) { out.push(t); });
    }
    return out.filter(Boolean).map(str);
  }

  function validateServedExam(exam, opts) {
    opts = opts || {};
    var issues = [];
    var warnings = [];
    function issue(code, module, teil, questionId, message) {
      issues.push({ code: code, module: module || null, teil: teil == null ? null : teil, questionId: questionId || null, message: message });
    }
    if (!exam || typeof exam !== 'object' || Array.isArray(exam)) {
      issue('exam_not_object', null, null, null, 'Exam is not an object');
      return { ok: false, issues: issues, warnings: warnings, hash: contentHash(exam) };
    }
    var lang = str(opts.lang || exam.lang).toLowerCase();
    var level = str(opts.level || exam.level).toUpperCase();
    var expected = EXPECTED_PARTS[lang + ':' + level];

    MODULES.forEach(function (module) {
      var parts = exam[module + 'Parts'] || [];
      if (expected && parts.length !== expected[module]) {
        issue('part_count_mismatch', module, null, null,
          module + ' has ' + parts.length + ' parts, expected ' + expected[module]);
      }
      var seenTeil = {};
      parts.forEach(function (part) {
        var teil = part.teil;
        if (teil != null) {
          if (seenTeil[teil]) issue('duplicate_teil', module, teil, null, 'Duplicate teil ' + teil);
          seenTeil[teil] = true;
        }
        visibleStrings(part, null).forEach(function (t) {
          if (PLACEHOLDER_RE.test(t)) issue('placeholder_visible', module, teil, null, 'Placeholder in visible text');
          if (INTERNAL_KEY_RE.test(t)) issue('internal_key_visible', module, teil, null, 'Internal key in visible text');
        });

        var qs = partQuestions(part);
        var material = materialText(part);

        if ((module === 'lesen' || module === 'horen') && qs.length && !material) {
          issue(module === 'lesen' ? 'passage_missing' : 'transcript_missing', module, teil, null,
            'Scorable part without material');
        }
        if ((module === 'lesen' || module === 'horen') && !qs.length) {
          issue('questions_missing', module, teil, null, 'Part without questions');
        }
        if ((module === 'schreiben' || module === 'sprechen') && !material && !qs.length) {
          issue('task_missing', module, teil, null, 'Production part without task');
        }

        // Speaking photo material: real asset, or a textual description rich
        // enough to speak from (degraded fallback, reported as warning).
        if (module === 'sprechen') {
          var sit = str(part.situation || part.task || part.instruction);
          var wantsPhoto = part.slotType === 'photo_description' || /\bphoto(graph)?\b/i.test(sit);
          var hasAsset = !!(part.imageUrl || part.photoUrl || part.image || part.photo);
          if (wantsPhoto && !hasAsset) {
            if (sit.trim().length >= 100) {
              warnings.push({ code: 'speaking_photo_text_fallback', module: module, teil: teil,
                message: 'Photo prompt served as text description; no photo asset' });
            } else {
              issue('speaking_material_missing', module, teil, null,
                'Photo speaking part without photo or usable description');
            }
          }
        }

        var passageIds = {};
        (part.passages || []).forEach(function (p) {
          var id = p && (p.id != null ? p.id : p.passageId);
          if (id != null) passageIds[str(id)] = true;
        });
        var adLetters = {};
        (part.ads || []).forEach(function (a, i) {
          var id = a && (a.id != null ? a.id : (a.key != null ? a.key : a.label));
          adLetters[norm(id != null ? id : 'abcdefghij'[i])] = true;
        });

        var seenQ = {};
        qs.forEach(function (q) {
          if (!q || typeof q !== 'object') {
            issue('question_not_object', module, teil, null, 'Question is not an object');
            return;
          }
          var qid = q.id != null ? str(q.id) : null;
          if (qid) {
            if (seenQ[qid]) issue('duplicate_question_id', module, teil, qid, 'Duplicate question id');
            seenQ[qid] = true;
          }
          visibleStrings(null, q).forEach(function (t) {
            if (PLACEHOLDER_RE.test(t)) issue('placeholder_visible', module, teil, qid, 'Placeholder in visible text');
            if (INTERNAL_KEY_RE.test(t)) issue('internal_key_visible', module, teil, qid, 'Internal key in visible text');
          });
          if (q.passageId != null && Object.keys(passageIds).length && !passageIds[str(q.passageId)] && !material) {
            issue('passage_ref_unresolved', module, teil, qid, 'passageId does not resolve to material');
          }
          var type = norm(q.type || q.questionType);
          var production = module === 'schreiben' || module === 'sprechen' ||
            type === 'short_answer' || type === 'planungsaufgabe' ||
            type === 'praesentation' || type === 'feedback_diskussion';
          var correct = q.correct != null ? q.correct : q.correctAnswer;
          if (!production && (correct == null || str(correct).trim() === '')) {
            issue('answer_key_missing', module, teil, qid, 'Scorable question without answer key');
            return;
          }
          var opts2 = optionTexts(q);
          if (opts2.length) {
            if (opts2.length < 2) issue('options_too_few', module, teil, qid, 'Fewer than two options');
            var seenOpt = {};
            opts2.forEach(function (t) {
              var k = norm(t).replace(/^[a-h][).:\-]\s*/, '');
              if (k && seenOpt[k]) issue('duplicate_option', module, teil, qid, 'Duplicate option text');
              seenOpt[k] = true;
            });
            if (!correctMatchesOptions(q)) {
              issue('answer_key_not_in_options', module, teil, qid, 'Answer key matches no option');
            }
          }
          if ((part.ads || []).length && type === 'matching') {
            var c = norm(correct);
            if (c && c !== '0' && c !== 'x' && !adLetters[c]) {
              issue('ads_key_not_in_ads', module, teil, qid, 'Matching key matches no ad');
            }
            // Review signal only: situation shares no content word with its
            // keyed ad while another ad shares >=2 — possible crossed key.
            if (c && c !== '0' && c !== 'x' && adLetters[c]) {
              var qw = contentWords(str(q.question) + ' ' + str(q.signText));
              if (Object.keys(qw).length >= 3) {
                var own = 0, bestOther = 0;
                (part.ads || []).forEach(function (a, i) {
                  var letter = norm(a && (a.id != null ? a.id : (a.key != null ? a.key : a.label)) || 'abcdefghij'[i]);
                  var n = overlapCount(qw, contentWords(JSON.stringify(a)));
                  if (letter === c) own = n; else if (n > bestOther) bestOther = n;
                });
                if (own === 0 && bestOther >= 2) {
                  warnings.push({ code: 'ads_key_review_suspected', module: module, teil: teil,
                    questionId: qid, message: 'Situation matches another ad better than its keyed ad; human review' });
                }
              }
            }
          }
        });

        // Swapped-bundle guard: a whole part whose questions share no content
        // word with its material is not answerable from that material.
        // Cloze/gapped parts are exempt (their stems are missing sentences).
        var slot = norm(part.slotType || part.blueprintSlot);
        var cloze = /cloze|gapped|gap_fill/.test(slot);
        if ((module === 'lesen' || module === 'horen') && material && !cloze && !(part.ads || []).length) {
          var mw = contentWords(material);
          var ratios = [];
          qs.forEach(function (q) {
            if (!q || norm(q.type) === 'gap_fill') return;
            var qw2 = contentWords(str(q.question) + ' ' + str(q.signText));
            var n2 = Object.keys(qw2).length;
            if (n2 >= 3) ratios.push(overlapCount(qw2, mw) / n2);
          });
          if (ratios.length >= 4) {
            var mean = ratios.reduce(function (a, b) { return a + b; }, 0) / ratios.length;
            if (mean < 0.02) {
              issue('material_question_mismatch_suspected', module, teil, null,
                'Questions share no content words with the part material; possible swapped bundle');
            }
          }
        }
      });
    });

    return { ok: issues.length === 0, issues: issues, warnings: warnings, hash: contentHash(exam) };
  }

  /** Split exams into servable / quarantined; never mutate the input list. */
  function filterServableExams(exams, opts) {
    var servable = [], quarantined = [];
    (exams || []).forEach(function (exam) {
      var r = validateServedExam(exam, opts);
      if (r.ok) servable.push(exam);
      else quarantined.push({ examId: exam && (exam.examId || exam.id) || null, hash: r.hash, issues: r.issues });
    });
    return { servable: servable, quarantined: quarantined };
  }

  /**
   * Vocab fragment guard: "appen" must not be saved when the context word is
   * "happen" and "appen" never appears as a standalone word in the context.
   */
  function isVocabFragment(word, context) {
    var w = norm(word);
    if (!w || w.length < 3) return false;
    var ctx = norm(context);
    if (!ctx) return false;
    var tokens = ctx.match(/[a-zà-öø-ÿäöüß]+/g) || [];
    if (tokens.indexOf(w) !== -1) return false;
    return tokens.some(function (t) { return t.length > w.length && t.slice(-w.length) === w; });
  }

  /** Answered/total for objective items, for the mostly-blank submit warning. */
  function blankRatio(exam, answers) {
    var total = 0;
    ['lesen', 'horen'].forEach(function (module) {
      (exam && exam[module + 'Parts'] || []).forEach(function (part) {
        total += partQuestions(part).length;
      });
    });
    if (!total) return { total: 0, answered: 0, ratio: 0 };
    var answered = 0;
    Object.keys(answers || {}).forEach(function (k) {
      var v = answers[k];
      if (v != null && str(v).trim() !== '') answered++;
    });
    answered = Math.min(answered, total);
    return { total: total, answered: answered, ratio: 1 - answered / total };
  }

  var api = {
    validateServedExam: validateServedExam,
    filterServableExams: filterServableExams,
    isVocabFragment: isVocabFragment,
    blankRatio: blankRatio,
    contentHash: contentHash,
    EXPECTED_PARTS: EXPECTED_PARTS,
  };
  global.ServedContentGate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
