#!/usr/bin/env node
/** Offline tests for ServedContentGate. No network, no APIs. */
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gate = require(path.join(ROOT, 'js/engine/validation/servedContentGate.js'));

function mcq(id, question, correct = 'a') {
  return { id, type: 'multiple_choice', question, correct, options: ['a) Alpha market garden', 'b) Beta station office'] };
}
function validExam() {
  const lesen = [1, 2, 3, 4, 5].map((teil) => ({
    teil,
    text: 'Der Markt im Garten ist am Samstag geöffnet und viele Leute kaufen dort Gemüse.',
    questions: [mcq(`l${teil}-1`, 'Wann ist der Markt im Garten geöffnet?'),
                mcq(`l${teil}-2`, 'Was kaufen Leute auf dem Markt?')],
  }));
  const horen = [1, 2, 3, 4].map((teil) => ({
    teil,
    transcript: 'Frau: Der Zug zum Bahnhof fährt heute um acht Uhr vom Gleis drei ab.',
    questions: [mcq(`h${teil}-1`, 'Wann fährt der Zug zum Bahnhof?')],
  }));
  const schreiben = [1, 2, 3].map((teil) => ({ teil, task: 'Schreiben Sie eine E-Mail an Ihren Freund.' }));
  const sprechen = [1, 2, 3].map((teil) => ({ teil, situation: 'Planen Sie gemeinsam ein Fest im Park.' }));
  return { examId: 'test-de-B1', lang: 'de', level: 'B1', lesenParts: lesen, horenParts: horen, schreibenParts: schreiben, sprechenParts: sprechen };
}

let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }

check('valid exam passes', () => {
  const r = gate.validateServedExam(validExam(), { lang: 'de', level: 'B1' });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
});

check('answer key outside options quarantines', () => {
  const e = validExam();
  e.lesenParts[0].questions[0].correct = 'z';
  const r = gate.validateServedExam(e);
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.code === 'answer_key_not_in_options'));
});

check('missing transcript quarantines', () => {
  const e = validExam();
  e.horenParts[0].transcript = '';
  const r = gate.validateServedExam(e);
  assert.ok(r.issues.some((i) => i.code === 'transcript_missing'));
});

check('duplicate question id and duplicate option quarantine', () => {
  const e = validExam();
  e.lesenParts[0].questions[1].id = e.lesenParts[0].questions[0].id;
  e.lesenParts[1].questions[0].options = ['a) Same', 'b) Same'];
  const codes = gate.validateServedExam(e).issues.map((i) => i.code);
  assert.ok(codes.includes('duplicate_question_id'));
  assert.ok(codes.includes('duplicate_option'));
});

check('ads key outside ads quarantines', () => {
  const e = validExam();
  e.lesenParts[2] = {
    teil: 3,
    ads: [{ id: 'a', text: 'Fahrrad zu verkaufen' }, { id: 'b', text: 'Wohnung zu vermieten' }],
    questions: [{ id: 's1', type: 'matching', question: 'Sie suchen ein Fahrrad.', correct: 'j' }],
  };
  const r = gate.validateServedExam(e);
  assert.ok(r.issues.some((i) => i.code === 'ads_key_not_in_ads'));
});

check('swapped bundle (zero material overlap) quarantines', () => {
  const e = validExam();
  e.lesenParts[0].text = 'Quantum photons entangle electrons inside superconducting laboratory circuits.';
  e.lesenParts[0].questions = [1, 2, 3, 4].map((i) =>
    mcq(`x${i}`, 'Welche Farbe hat der Gartenmarkt am Samstagmorgen?'));
  const r = gate.validateServedExam(e);
  assert.ok(r.issues.some((i) => i.code === 'material_question_mismatch_suspected'));
});

check('placeholder and internal key visible quarantine', () => {
  const e = validExam();
  e.sprechenParts[0].situation = 'TODO {{name}} speaking_task_2';
  const codes = gate.validateServedExam(e).issues.map((i) => i.code);
  assert.ok(codes.includes('placeholder_visible'));
  assert.ok(codes.includes('internal_key_visible'));
});

check('photo speaking without asset or description quarantines; rich text warns', () => {
  const e = validExam();
  e.lang = 'en';
  e.sprechenParts.push({ teil: 4, slotType: 'photo_description', situation: 'Look at the photo.' });
  let r = gate.validateServedExam(e, { lang: 'en', level: 'B1' });
  assert.ok(r.issues.some((i) => i.code === 'speaking_material_missing'));
  e.sprechenParts[3].situation =
    'Look at the photograph. It shows a family sharing a meal together at home in a bright kitchen. ' +
    'Talk about the people, the food on the table, and how they seem to be feeling.';
  r = gate.validateServedExam(e, { lang: 'en', level: 'B1' });
  assert.ok(!r.issues.some((i) => i.code === 'speaking_material_missing'));
  assert.ok(r.warnings.some((w) => w.code === 'speaking_photo_text_fallback'));
});

check('filterServableExams splits without mutating', () => {
  const good = validExam();
  const bad = validExam();
  bad.examId = 'bad';
  bad.horenParts = [];
  const { servable, quarantined } = gate.filterServableExams([good, bad], { lang: 'de', level: 'B1' });
  assert.equal(servable.length, 1);
  assert.equal(quarantined.length, 1);
  assert.equal(quarantined[0].examId, 'bad');
});

check('vocab fragment guard', () => {
  assert.equal(gate.isVocabFragment('appen', 'What will happen tomorrow?'), true);
  assert.equal(gate.isVocabFragment('happen', 'What will happen tomorrow?'), false);
  assert.equal(gate.isVocabFragment('appen', 'Das Wort appen steht hier.'), false);
  assert.equal(gate.isVocabFragment('market', 'The market is open'), false);
});

check('blank ratio', () => {
  const e = validExam();
  const r = gate.blankRatio(e, { lesen_1_l1: 'a', horen_1_h1: ' ' });
  assert.equal(r.total, 14);
  assert.equal(r.answered, 1);
  assert.ok(r.ratio > 0.5);
});

check('content hash changes with content', () => {
  const a = validExam();
  const b = validExam();
  b.lesenParts[0].text += ' Neu.';
  assert.notEqual(gate.contentHash(a), gate.contentHash(b));
  assert.equal(gate.contentHash(a), gate.contentHash(validExam()));
});

console.log(`\n${passed} served-content-gate tests passed`);
