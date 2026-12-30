'use strict';

/**
 * Live AI personal-exam generation is disabled unless ALLOW_LIVE_GEN=1
 * (Netlify env + matching client flag). Default: off.
 */
function isAllowLiveGenEnabled() {
  const v = String(process.env.ALLOW_LIVE_GEN || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

const { newAiRequestId, logAiError } = require('./aiErrors.js');

function liveGenDisabledResponse(jsonResponse, cors) {
  return jsonResponse(503, cors, {
    ok: false,
    error: 'live_gen_disabled',
    message: 'Live AI exam generation is temporarily unavailable.',
    requestId: newAiRequestId(),
    billed: false,
  });
}

function verifyUnavailableResponse(jsonResponse, cors, reason) {
  const requestId = newAiRequestId();
  // `reason` may be an upstream provider message. Keep it server-side only.
  const err = reason instanceof Error ? reason : new Error(String(reason || 'verify_unavailable'));
  logAiError({ requestId, provider: 'ai', operation: 'exam_verify', err, billed: false });
  return jsonResponse(503, cors, {
    ok: false,
    error: 'verify_unavailable',
    message: 'Exam verification could not run. The exam was not delivered.',
    requestId,
    billed: false,
  });
}

module.exports = {
  isAllowLiveGenEnabled,
  liveGenDisabledResponse,
  verifyUnavailableResponse,
};
