import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const forbidden = [
  'AI sessions you generated are saved here',
  'AI quizzes you generated are saved here',
  'Las sesiones con IA que generaste quedan aquí',
  'Les sessions IA générées sont ici',
  'Le sessioni IA che hai generato restano qui',
  'without spending credits',
  'sin gastar créditos',
  'sans dépenser de crédits',
  'senza spendere crediti',
  'Replay (no credits)',
  'Retake (no credits)',
  'Replay uses TTS (no credits)',
  'generate a new one anytime (2 credits)',
];
const roots = ['js', 'index.html', 'dist'];
assert.ok(fs.existsSync('dist'), 'dist/ missing: run the site build before this test');
const hits = [];
function scan(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(p)) scan(path.join(p, name));
    return;
  }
  if (!/\.(?:js|html|json|txt|md)$/.test(p)) return;
  const text = fs.readFileSync(p, 'utf8');
  for (const phrase of forbidden) if (text.includes(phrase)) hits.push(`${p}: ${phrase}`);
}
for (const root of roots) scan(root);
assert.deepEqual(hits, [], `stale Saved Practice AI/credits copy:\n${hits.join('\n')}`);
const app = fs.readFileSync('dist/app.html', 'utf8');
for (const asset of ['vocabModuleLocale.js?v=6','savedVocabQuizzes.js?v=3','savedVocabPhrases.js?v=2','savedListeningGames.js?v=2','savedVocabPractice.js?v=3','betaNoAi.js?v=7']) {
  assert.ok(app.includes(asset), `dist/app.html missing cache-bust ${asset}`);
}
console.log('OK saved practice copy clean in source and dist');
