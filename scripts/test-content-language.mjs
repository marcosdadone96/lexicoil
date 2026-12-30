/**
 * Language guard for served German/English content (exam catalogue + reusable seed).
 * Catches classes of slips, not single sentences: text in another language, doubled
 * words or full stops, "ein Paar" for "a few", nouns after "zu" without a capital.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';

const RULES = {
  de: [
    ['Spanish text', /\b(las|una|para|pero|según|regla|niños|opción|establece)\b/i],
    ['doubled word', /\b(weil|dass|und|oder|nicht|mit|für|ist) \1\b/i],
    ['double full stop', /(?<!\.)\.\.(?!\.)/],
    ['"ein Bisschen"', /\b[Ee]in Bisschen\b/],
    ['"ein Paar" meaning a few', /\bein Paar (Tipps|Fragen|Bücher|Tricks|Snacks|einfache|praktische|tolle)\b/],
    ['noun without capital after "zu"', /\bzu (informationen|geschäften|konflikten|familien|feiertagen|freizeitaktivitäten|problemen)\b/],
    ['noun without capital after "etwas"', /\betwas (wichtiges|vergessenes|neues|besonderes|gutes)\b(?! [A-ZÄÖÜ])/],
    ['adjective or adverb with capital', /\b(die|das|ist|zu|einen|ein) (Viel|Wichtiger|Besser|Täglich|Langen|Langes|Schwer|Teuer|Müde|Unmöglich)(?= [a-zäöü]|[.,])/],
  ],
  en: [
    ['doubled word', /\b(at|the|a|to|of|and|is) \1\b/i],
    ['double full stop', /(?<!\.)\.\.(?!\.)/],
  ],
};
const SKIP = /^_|note|review|provenance|^id$|tags?$/i;

const problems = [];
let texts = 0;
function walk(node, lang, file, where) {
  if (typeof node === 'string') {
    if (!/\s/.test(node)) return;
    texts++;
    for (const [name, re] of RULES[lang]) {
      const m = node.match(re);
      if (m) problems.push(`${file} ${where}: ${name}: "${node.slice(Math.max(0, m.index - 25), m.index + 35)}"`);
    }
    return;
  }
  if (!node || typeof node !== 'object') return;
  const id = node.examId || node.id || where;
  for (const k of Object.keys(node)) if (Array.isArray(node) || !SKIP.test(k)) walk(node[k], lang, file, id);
}

for (const [lang, level] of [['de', 'A2'], ['de', 'B1'], ['en', 'B1']]) {
  for (const dir of ['data/exams', 'library/reusable-seed']) {
    const file = `${dir}/${lang}_${level}.json`;
    if (fs.existsSync(file)) walk(JSON.parse(fs.readFileSync(file, 'utf8')), lang, file, '');
  }
}
// Lesen Teil 4: a forum opinion must let the reader work out the stance. A closing
// "Ich bin dafür" / "Deshalb sage ich Nein" gives the ja/nein answer away.
const VERDICT = /\b(ich bin|bin ich)\b[^.!?]{0,20}\b(dafür|dagegen)\b|\b(ich sage|sage ich|und sage) (Ja|Nein)\b|\b(ich lehne|lehne ich)\b|\b(ich unterstütze|unterstütze ich) (den|diesen) (Vorschlag|Plan)\b|\bfinde ich den Vorschlag (nicht )?gut\b|\bVorschlag nicht gut\b/i;
let opinions = 0;
const catalogue = JSON.parse(fs.readFileSync('data/exams/de_B1.json', 'utf8'));
for (const exam of Array.isArray(catalogue) ? catalogue : catalogue.exams) {
  for (const part of exam.lesenParts || []) {
    if (Number(part.teil) !== 4) continue;
    for (const q of part.questions || []) {
      if (!q.signText) continue;
      opinions++;
      if (VERDICT.test(q.signText)) problems.push(`${exam.examId}: opinion states the answer: "${q.signText.slice(-80)}"`);
    }
  }
}
assert.ok(opinions >= 100, `only ${opinions} Teil 4 opinions read`);
assert.ok(texts > 5000, `only ${texts} texts read: the guard is not looking at the content`);
assert.equal(problems.length, 0, `${problems.length} language slips:\n${problems.slice(0, 40).join('\n')}`);
console.log(`OK content language: ${texts} texts, ${opinions} opinions, 0 slips`);
