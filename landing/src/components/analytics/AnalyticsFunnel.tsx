'use client';

import { useEffect } from 'react';

type LcAnalyticsWindow = Window & {
  LcAnalytics?: {
    trackLandingView: (input: Record<string, string>) => boolean;
    trackPricingViewed: (input: Record<string, string>) => boolean;
  };
};

/**
 * Fires consent-gated GA4 funnel events once the shared lcAnalytics script
 * (loaded deferred by the layout) is available and consent is granted.
 * Polling is bounded; without consent nothing is sent or stored.
 */
export function trackWhenReady(
  method: 'trackLandingView' | 'trackPricingViewed',
  input: Record<string, string>,
) {
  let tries = 0;
  const attempt = () => {
    const analytics = (window as LcAnalyticsWindow).LcAnalytics;
    if (analytics?.[method]?.(input)) return;
    if (++tries < 40) window.setTimeout(attempt, 500);
  };
  attempt();
}

export function AnalyticsFunnel({ certification }: { certification?: string }) {
  useEffect(() => {
    trackWhenReady('trackLandingView', {
      ...(certification ? { certification } : {}),
      surface: certification ? 'exam_landing' : 'home',
    });
  }, [certification]);
  return null;
}
