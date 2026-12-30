export const APP_URL = '/app.html';

/** Static offline demo — no account, no AI quota (`/demo` redirects here on Netlify). */
export const DEMO_URL = '/demo';

/** Default combo for the main call to action. */
export const LAUNCH_LIVE_EXAM = { lang: 'de', level: 'B1' } as const;

/** Commercial launch catalogue: only Goethe B1 and Cambridge B1 are sold.
 *  Keep in sync with data/exams/availability.json status "live". */
export const LIVE_EXAMS: ReadonlyArray<{ lang: string; level: string }> = [
  { lang: 'de', level: 'B1' },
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
    aiCreditsRolloverMax: 50,
  },
  proMax: {
    priceLabel: 'EUR 24',
    examsPerMonth: 12,
    aiCreditsPerMonth: 150,
  },
} as const;

/** False during the beta without AI: Pro and credits are announced, not sold. */
export const AI_LIVE = process.env.NEXT_PUBLIC_AI_LIVE === '1';

/** Server/client AI credit costs shown publicly (netlify/functions/lib/aiCredits.js). */
export const AI_CREDIT_COSTS = {
  speaking: 2,
  vocabQuiz: 2,
  listeningGame: 2,
  writing: 1,
  personalizedExam: 4,
} as const;

export const EXAM_FORMATS = [
  'Goethe B1 — available now',
  'Cambridge B1 Preliminary — available now',
  'Reading · Listening · Writing · Speaking',
] as const;
export const EXAM_SEO_PAGES = [
  { slug: 'goethe-b1', title: 'Goethe B1', cert: 'Goethe-Zertifikat B1', lang: 'de', level: 'B1' },
  { slug: 'cambridge-b1', title: 'Cambridge B1', cert: 'PET / B1 Preliminary', lang: 'en', level: 'B1' },
] as const;
