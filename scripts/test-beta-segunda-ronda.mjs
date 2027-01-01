#!/usr/bin/env node
/** Segunda ronda beta: cuota curated, retakes, personal producción, auth local, popup, dist. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Cuota 10: curated nuevo cuenta en beta, reciclado no; sin pre-bloqueo de retakes.
const quota = read('js/bootstrap/featureQuota.js');
assert.match(quota, /!LcAiMode\.aiLive\(\)\) return true;/, 'beta curated charges quota');
assert.match(quota, /hit\.recycled\) return false;/, 'recycled retake free');
assert.match(quota, /Goethe B1 \+ Cambridge B1/, 'account panel shows both certifications');
assert.match(quota, /Pro is not on sale during the beta\. Your allowance renews/, 'personal pool beta hint');
const appFeatures = read('js/bootstrap/appFeatures.js');
assert.doesNotMatch(appFeatures, /canStartStandardExam\(S\.subject/, 'no quota pre-block before cascade');
assert.match(appFeatures, /charges && !canGenerate\(\)/, 'block only chargeable hits at quota');

// Personal Schreiben/Sprechen: production prompts are not rejected for vocab coverage.
const plan = require('../netlify/functions/lib/personalModuleVocabPlan.js');
assert.equal(plan.isProductionModule('schreiben'), true);
assert.equal(plan.isProductionModule('sprechen'), true);
assert.equal(plan.planDecisionFromText(0, 3, 'schreiben'), 'serve_partial');
assert.equal(plan.planDecisionFromText(0, 3, 'lesen'), 'reject');
const gen = read('js/ui/exam/examGeneration.js');
assert.match(gen, /productionModule && serverDecision === 'reject'/, 'client serves production partial');

// Landing invite/50/FAQ/demo + AuthModal móvil.
const faq = read('landing/src/components/sections/FAQSection.tsx');
assert.match(faq, /invite-only for the first 50/);
assert.match(faq, /both in the same account: 10 mock exams/);
assert.doesNotMatch(faq, /Free includes one of them/);
for (const f of ['HeroSection', 'SocialProofSection']) {
  assert.doesNotMatch(read(`landing/src/components/sections/${f}.tsx`), /AI quota/, f);
}
const modal = read('landing/src/components/ui/AuthModal.tsx');
assert.match(modal, /max-h-\[calc\(100dvh-2rem\)\][^"]*overflow-y-auto/, 'modal scrolls on mobile');
assert.match(modal, /aria-label="Close"/, 'modal close button');

// Dist sin server/BETA.
const assemble = read('scripts/assemble-dist.mjs');
assert.doesNotMatch(assemble, /^\s+'server\.mjs',/m);
assert.doesNotMatch(assemble, /^\s+'BETA\.md',/m);
if (fs.existsSync(new URL('../dist', import.meta.url))) {
  assert.equal(fs.existsSync(new URL('../dist/server.mjs', import.meta.url)), false, 'dist/server.mjs absent');
  assert.equal(fs.existsSync(new URL('../dist/BETA.md', import.meta.url)), false, 'dist/BETA.md absent');
}

// EN builder: Cambridge B1 132 min + Writing 100.
const builder = read('js/library/ExamBuilder.js');
assert.match(builder, /B1: \{ lesen: '45 minutes', horen: '30 minutes', schreiben: '45 minutes', sprechen: '12 minutes' \}/);
assert.match(builder, /part\.minWords = 100;/);

// Auth local fail-closed + sin password en claro.
const auth = read('js/services/authClient.js');
assert.match(auth, /localMode = !cloudEnabled && configOk && isLocalDevHost\(\);/);
assert.doesNotMatch(auth, /pw: password/);
assert.match(auth, /pwHash: await localPasswordHash/);
assert.match(auth, /lc_saved_phrases_del/);
assert.match(auth, /lc_saved_listening_del/);

// No pintar datos pre-auth.
const init = read('js/bootstrap/init.js');
assert.doesNotMatch(init, /else paintDashboard\(\);/);
assert.match(init, /Never paint cached user data before auth resolves/);

// Popup: click (no pointerdown), sin auto-guardar, cerrar.
const tooltip = read('js/ui/vocabulary/tooltip.js');
assert.doesNotMatch(tooltip, /addEventListener\('pointerdown'/);
assert.doesNotMatch(tooltip, /void saveWordQuick/);
assert.match(tooltip, /vt-close vt-interactive/);
const css = read('assets/css/app.css');
assert.match(css, /\.vt-close\{[^}]*width:44px;height:44px/);
assert.match(css, /\.vt-save\{[^}]*min-height:44px/);

console.log('OK beta segunda ronda regressions');
