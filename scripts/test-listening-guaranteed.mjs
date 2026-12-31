#!/usr/bin/env node
/** Offline tests for guaranteed B1 listening playback and audio manifest gates. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveServedExams } from './lib/servedExams.mjs';
import { collectExamTtsJobs } from './lib/ttsJobs.mjs';
import {
  buildExamAudioManifest,
  compareExamAudioManifest,
  examAudioCoverage,
  readExamAudioManifest,
} from './lib/examAudioManifest.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { isOfficialExamClip } = require(path.join(ROOT, 'netlify/functions/lib/examAudioManifest.js'));

// Manifest is exact, committed, and only allows served B1 clips.
const expectedManifest = await buildExamAudioManifest();
const committedManifest = readExamAudioManifest();
assert.deepEqual(compareExamAudioManifest(expectedManifest, committedManifest), {
  missingFromManifest: [],
  staleInManifest: [],
});
assert.ok(committedManifest.clips.length > 0);
assert.ok(committedManifest.clips.every((c) => c.level === 'B1' && (c.lang === 'de' || c.lang === 'en')));

// Coverage reporting is honest: it counts local MP3s and missing clips.
const coverage = await examAudioCoverage();
assert.equal(coverage.length, 2);
for (const row of coverage) {
  assert.equal(row.cached + row.missing, row.clips);
  assert.ok(row.exams > 0 && row.clips > 0);
}

// A changed transcript is manifest drift, not a silent cache miss.
const drift = compareExamAudioManifest(
  { clips: [{ lang: 'de', level: 'B1', voice: 'de-DE', hash: 'aaaaaaaaaaaaaaaa' }] },
  { clips: [{ lang: 'de', level: 'B1', voice: 'de-DE', hash: 'bbbbbbbbbbbbbbbb' }] },
);
assert.equal(drift.missingFromManifest.length, 1);
assert.equal(drift.staleInManifest.length, 1);

// Free official path is allowlist-only; arbitrary text cannot use it.
const sample = committedManifest.clips[0];
assert.equal(
  isOfficialExamClip({ purpose: 'exam', level: 'B1', lang: sample.lang, voice: sample.voice, text: 'not the transcript' }),
  false,
);
assert.equal(
  isOfficialExamClip({ purpose: 'custom', level: 'B1', lang: sample.lang, voice: sample.voice, text: 'anything' }),
  false,
);

// Handler: Free/anonymous official B1 clip synthesizes once and caches; custom text does not.
{
  const served = await resolveServedExams('de', 'B1');
  const job = collectExamTtsJobs(served.exams[0], 'de')[0];
  const blobs = new Map();
  const store = {
    async get(key, opts) {
      const value = blobs.get(key);
      return value == null ? null : opts?.type === 'json' ? JSON.parse(value) : value;
    },
    async setJSON(key, value) { blobs.set(key, JSON.stringify(value)); return { modified: true }; },
  };
  const blobStorePath = path.join(ROOT, 'netlify/functions/lib/blobStore.js');
  require.cache[blobStorePath] = {
    id: blobStorePath, filename: blobStorePath, loaded: true,
    exports: { getStoreForEvent: () => store, STORE_NAME: 'lexicoil-data' },
  };
  const previousProvider = process.env.TTS_PROVIDER;
  const previousAiMode = process.env.LC_AI_MODE;
  process.env.TTS_PROVIDER = 'stub';
  process.env.LC_AI_MODE = 'on'; // synthesis path; beta serves cached clips only
  try {
    const tts = require(path.join(ROOT, 'netlify/functions/tts.js')).handler;
    const event = (body) => ({
      httpMethod: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://lexicoil.com' },
      queryStringParameters: null,
      body: JSON.stringify(body),
    });
    const official = await tts(event({
      text: job.text, voice: job.voice, lang: 'de', purpose: 'exam', level: 'B1',
    }));
    const officialBody = JSON.parse(official.body);
    assert.equal(official.statusCode, 200);
    assert.equal(officialBody.found, true);
    assert.ok(officialBody.audioBase64.length > 0);
    assert.equal(blobs.size, 1, 'official clip is cached for later plays');

    const arbitrary = await tts(event({
      text: 'Arbitrary text must not use the official exam path.',
      voice: job.voice, lang: 'de', purpose: 'exam', level: 'B1',
    }));
    assert.equal(JSON.parse(arbitrary.body).found, false);
    assert.equal(blobs.size, 1);
  } finally {
    process.env.TTS_PROVIDER = previousProvider;
    if(previousAiMode===undefined)delete process.env.LC_AI_MODE;else process.env.LC_AI_MODE=previousAiMode;
  }
}

// Browser audio harness.
let voices = [];
let utteranceBehavior = 'start-end';
const audioInstances = [];
class FakeAudio {
  constructor(url) {
    this.url = url;
    audioInstances.push(this);
  }
  setAttribute() {}
  pause() {}
  async play() {
    if (String(this.url).includes('fail')) throw new Error('blocked');
    queueMicrotask(() => {
      this.onplaying?.();
      this.onended?.();
    });
  }
}
class FakeUtterance {
  constructor(text) { this.text = text; }
}
const speechSynthesis = {
  speaking: false,
  getVoices: () => voices,
  cancel() { this.speaking = false; },
  speak(u) {
    this.speaking = true;
    queueMicrotask(() => {
      if (utteranceBehavior === 'start-end') {
        u.onstart?.();
        this.speaking = false;
        u.onend?.();
      } else if (utteranceBehavior === 'end-no-start') {
        this.speaking = false;
        u.onend?.();
      } else if (utteranceBehavior === 'error') {
        this.speaking = false;
        u.onerror?.({ error: 'synthesis-failed' });
      }
    });
  },
};
const context = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  localStorage: { getItem: () => null, setItem() {} },
  Audio: FakeAudio,
  SpeechSynthesisUtterance: FakeUtterance,
  Blob,
  URL,
  atob,
  notify() {},
  fetchTtsAudio: async () => null,
  ttsVoiceForLang: (lang) => (lang === 'de' ? 'de-DE' : 'en-GB'),
};
context.window = context;
context.window.speechSynthesis = speechSynthesis;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/bootstrap/audio.js'), 'utf8'), context, {
  filename: 'js/bootstrap/audio.js',
});

// Wrong-language voice is rejected.
voices = [{ name: 'English', lang: 'en-US', localService: true }];
assert.equal(context.bestBrowserVoice('de'), null);
assert.equal(await new Promise((res) => context._speakWithBrowser('Hallo', 'de', res)), false);

// Correct voice must actually start before success.
voices = [{ name: 'Deutsch', lang: 'de-DE', localService: true }];
utteranceBehavior = 'end-no-start';
assert.equal(await new Promise((res) => context._speakWithBrowser('Hallo', 'de', res)), false);
utteranceBehavior = 'start-end';
let starts = 0;
assert.equal(
  await new Promise((res) => context._speakWithBrowser('Hallo', 'de', res, () => starts++)),
  true,
);
assert.equal(starts, 1);

// MP3 start is confirmed exactly once; failure never starts.
starts = 0;
assert.equal(await context.playMp3Url('ok.mp3', null, () => starts++), true);
assert.equal(starts, 1);
starts = 0;
assert.equal(await context.playMp3Url('fail.mp3', null, () => starts++), false);
assert.equal(starts, 0);

// Multi-voice preflight: one missing segment + no browser voice = no sound, no commit.
voices = [{ name: 'English', lang: 'en-US', localService: true }];
context.fetchTtsAudio = async (text) => (text === 'one' ? { url: 'one.mp3' } : null);
audioInstances.length = 0;
let commits = 0;
assert.equal(
  await context.playMultiVoiceSegments(
    [{ text: 'one', voice: 'v1' }, { text: 'two', voice: 'v2' }],
    'de',
    null,
    { onCommit: () => commits++ },
  ),
  false,
);
assert.equal(audioInstances.length, 0, 'preflight failure must not start segment one');
assert.equal(commits, 0);

// Partial playback failure does not commit.
context.fetchTtsAudio = async (text) => ({ url: text === 'one' ? 'one.mp3' : 'fail.mp3' });
assert.equal(
  await context.playMultiVoiceSegments(
    [{ text: 'one', voice: 'v1' }, { text: 'two', voice: 'v2' }],
    'de',
    null,
    { onCommit: () => commits++ },
  ),
  false,
);
assert.equal(commits, 0);

// All segments sounding commits exactly once.
context.fetchTtsAudio = async (text) => ({ url: `${text}.mp3` });
assert.equal(
  await context.playMultiVoiceSegments(
    [{ text: 'one', voice: 'v1' }, { text: 'two', voice: 'v2' }],
    'de',
    null,
    { onCommit: () => commits++ },
  ),
  true,
);
assert.equal(commits, 1);

// Exam runner counter: load the real file with minimal stubs and drive failure/success.
const runnerContext = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  document: { getElementById: () => null, addEventListener() {} },
  window: { addEventListener() {} },
  sessionStorage: { setItem() {}, getItem: () => null },
  S: {
    subject: 'de',
    level: 'B1',
    listenPlays_0: 2,
    examData: {
      lang: 'de',
      level: 'B1',
      horenParts: [{ transcript: 'Hallo Welt', plays: 2 }],
    },
  },
  ListeningScript: {
    singleVoiceText: (text) => text,
    singleVoiceFor: (_text, _lang, fallback) => fallback,
    isMultiVoice: () => false,
    prepare: (text) => [{ text, voice: 'de-DE' }],
  },
  normalizeTtsQueryText: (text) => text,
  ttsVoiceForLang: () => 'de-DE',
  unlockWebAudio() {},
  autosaveSession() {},
  notify() {},
  isPro: () => false,
  fetchTtsAudio: async () => null,
  generateTtsAudio: async () => null,
  playTtsHit: async () => false,
  _speakWithBrowser: (_text, _lang, onEnd) => { onEnd(false); return false; },
};
vm.createContext(runnerContext);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/ui/exam/examRunner.js'), 'utf8'), runnerContext, {
  filename: 'js/ui/exam/examRunner.js',
});
assert.equal(await runnerContext.playListeningPassage(0, {}), false);
assert.equal(runnerContext.S.listenPlays_0, 2, 'failed audio must not consume a play');

runnerContext.fetchTtsAudio = async (_text, _voice, _lang, opts) => {
  assert.equal(opts.purpose, 'exam');
  assert.equal(opts.level, 'B1');
  return { url: 'official.mp3' };
};
runnerContext.playTtsHit = async (_hit, _onEnd, onStart) => { onStart(); return true; };
assert.equal(await runnerContext.playListeningPassage(0, {}), true);
assert.equal(runnerContext.S.listenPlays_0, 1, 'successful start consumes exactly one play');

console.log('OK   guaranteed listening playback, manifest gate, and Free official allowlist');
