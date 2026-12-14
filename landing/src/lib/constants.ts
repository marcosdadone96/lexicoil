export const APP_URL = '/app.html';

/** Static offline demo — no account, no AI quota (`/demo` redirects here on Netlify). */
export const DEMO_URL = '/demo.html';

/** Default combo for the main call to action. */
export const LAUNCH_LIVE_EXAM = { lang: 'de', level: 'B1' } as const;

/** Live in the app (data/exams/availability.json status "live"); the rest are SEO/waitlist.
 *  QA 14 Dec 2026 #12: the site said Cambridge was coming soon while the app served it. */
export const LIVE_EXAMS: ReadonlyArray<{ lang: string; level: string }> = [
  { lang: 'de', level: 'B1' },
  { lang: 'de', level: 'A2' },
  { lang: 'en', level: 'B1' },
];

export function isExamLiveAtLaunch(lang: string, level: string): boolean {
  return LIVE_EXAMS.some((e) => e.lang === lang && e.level === level);
}

export function appUrlForExam(lang: string, level: string): string {
  return `${APP_URL}?lang=${lang}&level=${level}`;
}

export const LAUNCH_APP_URL = appUrlForExam(LAUNCH_LIVE_EXAM.lang, LAUNCH_LIVE_EXAM.level);

/** Public pricing — keep in sync with AI_CREDITS_* env and Stripe prices. */export const PLAN_PRICING = {
  free: {
    priceLabel: 'EUR 0',
    examsPerMonth: 5,
    aiCreditsPerMonth: 6,
    poolPreview: 2,
  },
  pro: {
    priceLabel: 'EUR 13',
    examsPerMonth: 12,
    aiCreditsPerMonth: 40,
  },
  proMax: {
    priceLabel: 'EUR 24',
    examsPerMonth: 12,
    aiCreditsPerMonth: 150,
  },
} as const;

export const EXAM_FORMATS = [
  'Goethe A2 and B1 — available now',
  'Cambridge B1 Preliminary — available now',
  'DELE · Instituto Cervantes — coming soon',
  'More CEFR levels A1–C2 — coming soon',
  'Reading · Listening · Writing · Speaking',
] as const;
export const EXAM_SEO_PAGES = [
  { slug: 'goethe-a1', title: 'Goethe A1', cert: 'Start Deutsch 1', lang: 'de', level: 'A1' },
  { slug: 'goethe-a2', title: 'Goethe A2', cert: 'Start Deutsch 2', lang: 'de', level: 'A2' },
  { slug: 'goethe-b1', title: 'Goethe B1', cert: 'Goethe-Zertifikat B1', lang: 'de', level: 'B1' },
  { slug: 'goethe-b2', title: 'Goethe B2', cert: 'Goethe-Zertifikat B2', lang: 'de', level: 'B2' },
  { slug: 'goethe-c1', title: 'Goethe C1', cert: 'Goethe-Zertifikat C1', lang: 'de', level: 'C1' },
  { slug: 'cambridge-b1', title: 'Cambridge B1', cert: 'PET / B1 Preliminary', lang: 'en', level: 'B1' },
  { slug: 'cambridge-b2', title: 'Cambridge B2', cert: 'FCE / B2 First', lang: 'en', level: 'B2' },
  { slug: 'cambridge-c1', title: 'Cambridge C1', cert: 'CAE / C1 Advanced', lang: 'en', level: 'C1' },
] as const;
