#!/usr/bin/env node
/**
 * Build/check the committed B1 exam-audio manifest and report local MP3 coverage.
 *
 *   node scripts/exam-audio-manifest.mjs --write
 *   node scripts/exam-audio-manifest.mjs --check
 *   node scripts/exam-audio-manifest.mjs --coverage
 *
 * --check is the publication gate for transcript/hash drift. --coverage only
 * proves clips exist in local library/tts-cache; production also needs those
 * clips uploaded to Netlify Blobs (scripts/upload-tts-cache-to-blobs.mjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  buildExamAudioManifest,
  compareExamAudioManifest,
  examAudioCoverage,
  examAudioManifestPath,
  readExamAudioManifest,
} from './lib/examAudioManifest.mjs';

const mode = process.argv.includes('--write')
  ? 'write'
  : process.argv.includes('--coverage')
    ? 'coverage'
    : 'check';

if (mode === 'coverage') {
  const rows = await examAudioCoverage();
  let missing = 0;
  for (const row of rows) {
    missing += row.missing;
    console.log(
      `${row.lang}/${row.level} [${row.source}: ${row.origin}]: ${row.exams} exams, ${row.clips} clips, ` +
        `${row.cached} local MP3, ${row.missing} missing, ${row.examsWithMissing} exams with missing audio`,
    );
    row.missingKeys.slice(0, 5).forEach((key) => console.log(`  missing ${key}`));
  }
  if (missing) {
    console.error(`\nFAIL: ${missing} B1 exam clip(s) are not pregenerated locally.`);
    console.error('Generate with pregenerate-tts for de/B1 and en/B1, then upload to Blobs before deploy.');
    process.exit(1);
  }
  console.log('\nOK: every B1 exam clip exists locally. Upload/verify Blobs before deploy.');
  process.exit(0);
}

const expected = await buildExamAudioManifest();
if (mode === 'write') {
  const file = examAudioManifestPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(expected, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${path.relative(process.cwd(), file)}: ${expected.clips.length} clips`);
  process.exit(0);
}

let actual;
try {
  actual = readExamAudioManifest();
} catch (_) {
  console.error('FAIL: data/exams/tts-manifest-b1.json is missing or invalid. Run npm run build:exam-audio-manifest.');
  process.exit(1);
}
const diff = compareExamAudioManifest(expected, actual);
if (diff.missingFromManifest.length || diff.staleInManifest.length) {
  console.error(
    `FAIL: B1 exam-audio manifest drift: ${diff.missingFromManifest.length} new clip(s), ` +
      `${diff.staleInManifest.length} stale clip(s).`,
  );
  diff.missingFromManifest.slice(0, 5).forEach((key) => console.error(`  new ${key}`));
  diff.staleInManifest.slice(0, 5).forEach((key) => console.error(`  stale ${key}`));
  console.error('Rebuild the manifest, pregenerate/upload changed clips, then re-run --coverage.');
  process.exit(1);
}
console.log(`OK: B1 exam-audio manifest matches served transcripts (${expected.clips.length} clips).`);
