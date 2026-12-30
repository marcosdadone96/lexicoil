#!/usr/bin/env node
/**
 * Fail-closed audit of the B1 exams actually served (Goethe B1 published
 * snapshots adapted exactly as the browser adapts them + Cambridge B1 JSON).
 *
 *   node scripts/validate-served-content.mjs           # report only
 *   node scripts/validate-served-content.mjs --strict  # CI: exit 1 if any
 *     live exam fails the gate or the quarantine manifest is stale
 *   node scripts/validate-served-content.mjs --write-quarantine
 *     regenerate data/exams/content-quarantine-b1.json
 *
 * Offline/deterministic. Semantic key correctness still needs human audit;
 * exams passing here are "structurally servable", not semantically certified.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gate = require(path.join(ROOT, 'js/engine/validation/servedContentGate.js'));
const adapter = require(path.join(ROOT, 'js/data/publishedExamAdapter.js'));

const QUARANTINE_REL = 'data/exams/content-quarantine-b1.json';

function loadGoetheB1() {
  const dir = path.join(ROOT, 'library/published-exams/de/B1');
  const catalog = JSON.parse(fs.readFileSync(path.join(dir, '_catalog.json'), 'utf8'));
  return (catalog.exams || [])
    .filter((e) => e.status === 'live')
    .sort((a, b) => Number(a.slot || 0) - Number(b.slot || 0))
    .map((e) => {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, `${e.examId}.json`), 'utf8'));
      return adapter.publishedDocToServedExam(doc);
    });
}

function loadCambridgeB1() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'data/exams/en_B1.json'), 'utf8'));
}

export function auditServedB1() {
  const certs = [
    { id: 'goethe-b1', lang: 'de', level: 'B1', exams: loadGoetheB1() },
    { id: 'cambridge-b1', lang: 'en', level: 'B1', exams: loadCambridgeB1() },
  ];
  const report = { schema: 'served-content-quarantine/v1', certifications: {} };
  for (const cert of certs) {
    const servable = [];
    const quarantined = [];
    const warnings = [];
    for (const exam of cert.exams) {
      const r = gate.validateServedExam(exam, { lang: cert.lang, level: cert.level });
      const examId = exam.examId || exam.id;
      if (r.ok) servable.push({ examId, hash: r.hash });
      else quarantined.push({ examId, hash: r.hash, issues: r.issues });
      for (const w of r.warnings) warnings.push({ examId, ...w });
    }
    report.certifications[cert.id] = {
      lang: cert.lang, level: cert.level,
      total: cert.exams.length,
      servableCount: servable.length,
      quarantinedCount: quarantined.length,
      servable, quarantined, warnings,
      semanticAudit: 'pending-human-review',
    };
  }
  return report;
}

function main() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const write = args.includes('--write-quarantine');
  const report = auditServedB1();

  for (const [id, c] of Object.entries(report.certifications)) {
    console.log(`\n=== ${id}: ${c.servableCount}/${c.total} servable, ${c.quarantinedCount} quarantined ===`);
    for (const q of c.quarantined) {
      console.log(`  QUARANTINE ${q.examId} (${q.hash})`);
      for (const i of q.issues.slice(0, 8)) {
        console.log(`    - ${i.code} ${i.module || ''} teil=${i.teil ?? '-'} q=${i.questionId ?? '-'}: ${i.message}`);
      }
      if (q.issues.length > 8) console.log(`    … +${q.issues.length - 8} more`);
    }
    const warnByCode = {};
    for (const w of c.warnings) warnByCode[w.code] = (warnByCode[w.code] || 0) + 1;
    for (const [code, n] of Object.entries(warnByCode)) console.log(`  WARN ${code}: ${n}`);
  }

  const quarantinePath = path.join(ROOT, QUARANTINE_REL);
  const serialized = JSON.stringify(report, null, 2) + '\n';
  if (write) {
    fs.writeFileSync(quarantinePath, serialized, 'utf8');
    console.log(`\nWrote ${QUARANTINE_REL}`);
  }

  if (strict) {
    let failed = false;
    for (const [id, c] of Object.entries(report.certifications)) {
      if (c.quarantinedCount > 0) {
        console.error(`STRICT FAIL: ${id} has ${c.quarantinedCount} quarantined live exam(s)`);
        failed = true;
      }
      if (c.servableCount === 0) {
        console.error(`STRICT FAIL: ${id} has no servable exams`);
        failed = true;
      }
    }
    if (!write) {
      const existing = fs.existsSync(quarantinePath) ? fs.readFileSync(quarantinePath, 'utf8') : null;
      if (existing !== serialized) {
        console.error(`STRICT FAIL: ${QUARANTINE_REL} is stale; run --write-quarantine and review the diff`);
        failed = true;
      }
    }
    if (failed) process.exit(1);
    console.log('\nStrict served-content gate: OK');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
