#!/usr/bin/env node
/**
 * Exam mode gave Cambridge B1 210 minutes (B2 First times) and an 80-word target under tasks that
 * ask for 100. Checks what the learner gets against the blueprint, plus the beta privacy text.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { resolveServedExams } from './lib/servedExams.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const fn = (src, name) => { const i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return src.slice(i, src.indexOf('\n}\n', i) + 2); };
const generation = read('js/ui/exam/examGeneration.js');
const ctx = { S: { subject: 'en', level: 'B1' }, LEVELS: {} };
vm.runInNewContext(`${fn(generation, 'applyCambridgeB1Format')}\n${fn(read('js/ui/exam/examRunner.js'), 'officialExamMinutes')}`, ctx);
assert.match(fn(generation, 'normalizeExam'), /applyCambridgeB1Format\(out\)/, 'every exam goes through it');

const bp = JSON.parse(read('library/blueprints/cambridge_B1.json'));
const writing = bp.modules.find((m) => m.id === 'schreiben');
const { exams } = await resolveServedExams('en', 'B1');
assert.ok(exams.length);
for (const exam of exams) {
  const before = JSON.stringify(exam);
  const d = ctx.applyCambridgeB1Format({ ...exam, lang: 'en', level: 'B1' });
  assert.equal(JSON.stringify(exam), before, 'the cached exam is not modified');
  assert.equal(ctx.officialExamMinutes(d), 132, exam.id);
  // "10–12 minutes per pair" in the blueprint: the timer uses the upper bound.
  for (const m of bp.modules) assert.ok(m.time.includes(d.modules[m.id].time), `${exam.id} ${m.id}`);
  for (const p of d.schreibenParts) {
    const { min, max } = writing.parts.find((x) => x.teil === Number(p.teil ?? p.aufgabe)).wordsTarget;
    assert.deepEqual([p.minWords, p.maxWords], [min, max], exam.id);
  }
}
for (const other of [{ lang: 'de', level: 'B1' }, { lang: 'en', level: 'B2' }, { lang: 'en', level: 'B1', demo: true }]) {
  const d = { ...other, modules: { schreiben: { time: '60 Minuten' } }, schreibenParts: [{ minWords: 80 }] };
  assert.equal(JSON.stringify(ctx.applyCambridgeB1Format(structuredClone(d))), JSON.stringify(d), 'only Cambridge B1 exams change');
}

const { AI_LIVE } = (await import('../js/config/aiMode.js')).default;
if (!AI_LIVE) {
  const privacy = read('privacy.html');
  assert.doesNotMatch(privacy, /Anthropic|Gemini/, 'no AI provider is contacted in the beta');
  assert.match(privacy, /no payments are taken during the beta/i);
}
console.log(`OK: ${exams.length} Cambridge B1 exams with 132 minutes and a 100-word writing target`);
