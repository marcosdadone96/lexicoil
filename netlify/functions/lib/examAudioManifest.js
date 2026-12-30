'use strict';

const manifest = require('../../../data/exams/tts-manifest-b1.json');
const { textHash } = require('./ttsCacheLib.js');

const OFFICIAL_B1_CLIPS = new Set(
  (manifest.clips || []).map((clip) => `${clip.lang}:${clip.voice}:${clip.hash}`),
);

/**
 * Official Goethe/Cambridge B1 listening is part of the exam, not a Pro extra.
 * Only exact voice+transcript hashes from served B1 exams are allowlisted, so
 * this cannot be used as free arbitrary-text TTS.
 */
function isOfficialExamClip({ purpose, level, lang, voice, text } = {}) {
  if (purpose !== 'exam' || String(level || '').toUpperCase() !== 'B1') return false;
  const language = String(lang || '').slice(0, 2).toLowerCase();
  if (language !== 'de' && language !== 'en') return false;
  return OFFICIAL_B1_CLIPS.has(`${language}:${String(voice || '').trim()}:${textHash(text)}`);
}

module.exports = { isOfficialExamClip, OFFICIAL_B1_CLIPS };
