/**
 * examAudioManifest.mjs — the exact B1 listening clips the app may request.
 *
 * The manifest is committed (hashes only, no audio) and consumed by the TTS
 * function as an allowlist: official Goethe/Cambridge B1 audio is available to
 * Free users, while arbitrary/custom text still follows the paid TTS path.
 * If a transcript changes, its hash changes and --check fails until the
 * manifest is rebuilt and the new clip is pregenerated/uploaded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './loadEnv.mjs';
import { resolveServedExams } from './servedExams.mjs';
import { collectExamTtsJobs } from './ttsJobs.mjs';
import { readCache, ttsTextHash } from './ttsCache.mjs';

export const EXAM_AUDIO_TARGETS = [
  ['de', 'B1'],
  ['en', 'B1'],
];

export function examAudioManifestPath(root = ROOT) {
  return path.join(root, 'data', 'exams', 'tts-manifest-b1.json');
}

export function clipKey(clip) {
  return `${clip.lang}:${clip.voice}:${clip.hash}`;
}

export async function buildExamAudioManifest(root = ROOT) {
  const clips = new Map();
  const targets = [];
  for (const [lang, level] of EXAM_AUDIO_TARGETS) {
    const served = await resolveServedExams(lang, level, { root });
    let targetClips = 0;
    for (const exam of served.exams) {
      for (const job of collectExamTtsJobs(exam, lang)) {
        const clip = { lang, level, voice: job.voice, hash: ttsTextHash(job.text) };
        const key = clipKey(clip);
        if (!clips.has(key)) {
          clips.set(key, clip);
          targetClips++;
        }
      }
    }
    targets.push({ lang, level, source: served.source, origin: served.origin, exams: served.exams.length, clips: targetClips });
  }
  return {
    version: 1,
    purpose: 'official-exam-listening',
    targets,
    clips: [...clips.values()].sort((a, b) => clipKey(a).localeCompare(clipKey(b))),
  };
}

export function compareExamAudioManifest(expected, actual) {
  const expectedKeys = new Set((expected?.clips || []).map(clipKey));
  const actualKeys = new Set((actual?.clips || []).map(clipKey));
  return {
    missingFromManifest: [...expectedKeys].filter((k) => !actualKeys.has(k)).sort(),
    staleInManifest: [...actualKeys].filter((k) => !expectedKeys.has(k)).sort(),
  };
}

export async function examAudioCoverage(root = ROOT) {
  const rows = [];
  for (const [lang, level] of EXAM_AUDIO_TARGETS) {
    const served = await resolveServedExams(lang, level, { root });
    const clips = new Map();
    let examsWithMissing = 0;
    for (const exam of served.exams) {
      let examMissing = false;
      for (const job of collectExamTtsJobs(exam, lang)) {
        const hash = ttsTextHash(job.text);
        const key = `${lang}:${job.voice}:${hash}`;
        if (!clips.has(key)) {
          clips.set(key, { key, voice: job.voice, hash, cached: !!readCache(job.voice, job.text, lang, root) });
        }
        if (!clips.get(key).cached) examMissing = true;
      }
      if (examMissing) examsWithMissing++;
    }
    const values = [...clips.values()];
    rows.push({
      lang,
      level,
      source: served.source,
      origin: served.origin,
      exams: served.exams.length,
      examsWithMissing,
      clips: values.length,
      cached: values.filter((c) => c.cached).length,
      missing: values.filter((c) => !c.cached).length,
      missingKeys: values.filter((c) => !c.cached).map((c) => c.key),
    });
  }
  return rows;
}

export function readExamAudioManifest(root = ROOT) {
  return JSON.parse(fs.readFileSync(examAudioManifestPath(root), 'utf8'));
}
