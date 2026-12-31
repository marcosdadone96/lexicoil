'use strict';

/**
 * Permission to send promotional email. Off unless the person ticked the box;
 * the record keeps when and where, because we must be able to show it.
 */
function marketingConsentRecord(granted, source) {
  return { granted: granted === true, at: new Date().toISOString(), source };
}

function hasMarketingConsent(user) {
  return user?.marketingConsent?.granted === true;
}

module.exports = { marketingConsentRecord, hasMarketingConsent };
