'use client';

import { useAuthUi } from '@/context/AuthUiContext';
import { useAuth } from '@/hooks/useAuth';
import { tryExamAsGuest } from '@/lib/tryExam';
import { AI_CREDIT_COSTS, AI_LIVE, APP_URL, PLAN_PRICING } from '@/lib/constants';
import { Container } from '@/components/ui/Container';
import { useEffect, useRef } from 'react';
import { trackWhenReady } from '@/components/analytics/AnalyticsFunnel';

const PLANS = [
  {
    name: 'Free',
    price: PLAN_PRICING.free.priceLabel,
    period: 'month',
    desc: 'One certification to start. No credit card required.',
    features: [
      `${PLAN_PRICING.free.examsPerMonth} official mock exams per month`,
      `${PLAN_PRICING.free.aiCreditsPerMonth} AI credits/month (quiz, speaking, writing, listening game)`,
      `${PLAN_PRICING.free.poolPreview} curated pool exams as a preview`,
      'One certification: Goethe B1 or Cambridge B1',
      'Vocabulary deck & flashcards',
      'Retake saved exams (free)',
    ],
    cta: 'Try 5-min demo',
    popular: false,
    guest: true,
  },
  {
    name: 'Pro',
    price: PLAN_PRICING.pro.priceLabel,
    period: 'month',
    desc: 'Billed monthly. Cancel anytime.',
    features: [
      `${PLAN_PRICING.pro.examsPerMonth} exam generations per month`,
      `${PLAN_PRICING.pro.aiCreditsPerMonth} AI credits/month (roll over up to ${PLAN_PRICING.pro.aiCreditsRolloverMax} unused)`,
      'Personalized exams from your vocabulary',
      'Exam pool access within monthly limits · grammar coaching · TTS',
      'Full AI writing & speaking feedback',
      'Both Goethe B1 and Cambridge B1 · cloud sync',
    ],
    cta: 'Create account',
    popular: true,
    guest: false,
  },
  {
    name: 'Pro Max',
    price: PLAN_PRICING.proMax.priceLabel,
    period: 'month',
    desc: 'For intensive prep — same Pro access, more AI credits.',
    features: [
      `${PLAN_PRICING.proMax.examsPerMonth} exam generations per month`,
      `${PLAN_PRICING.proMax.aiCreditsPerMonth} AI credits/month`,
      'Everything in Pro',
      'Best for daily AI speaking & writing practice',
    ],
    cta: 'Create account',
    popular: false,
    guest: false,
  },
];

type Plan = Omit<(typeof PLANS)[number], 'price'> & { price: string };

const BETA_PLANS: Plan[] = [
  {
    ...PLANS[0],
    name: 'Free beta',
    desc: 'Invite-only for the first 50 users while we test. No credit card required.',
    features: [
      'Goethe B1 and Cambridge B1: 10 mock exams per month',
      'Automatic corrections for writing and speaking (rule-based, a guide only)',
      'Built-in dictionary: English and Spanish',
      'Vocabulary deck, quizzes and grammar drills',
      'Retake saved exams (free)',
    ],
  },
  {
    name: 'Pro with AI',
    price: 'Coming soon',
    period: '',
    desc: 'The next version. Not on sale yet.',
    features: [
      'Writing corrected sentence by sentence by an AI tutor',
      'A speaking partner that really answers you',
      'Full-text translation in context',
      'Complete exams written around your own vocabulary',
    ],
    cta: 'Join with invite code',
    popular: true,
    guest: false,
  },
];

export function PricingSection() {
  const plans: Plan[] = AI_LIVE ? PLANS : BETA_PLANS;
  const { openAuth } = useAuthUi();
  const { isLoggedIn } = useAuth();
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          trackWhenReady('trackPricingViewed', { surface: 'landing_pricing' });
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section ref={sectionRef} id="pricing" className="section-pad bg-[var(--bg-elevated)]/50">
      <Container>
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-3xl tracking-tight text-[var(--text-primary)] md:text-4xl lg:text-5xl">
            {AI_LIVE ? 'Simple, transparent pricing' : 'Free while in beta'}
          </h2>
          <p className="mt-4 text-lg font-semibold text-[var(--text-secondary)]">
            {AI_LIVE
              ? `Free includes ${PLAN_PRICING.free.aiCreditsPerMonth} AI credits every month. Upgrade for personalized exams and higher monthly limits.`
              : 'Free beta for the first 50 invited users, with automatic corrections. The AI tutor arrives in the next version.'}
          </p>
        </div>

        <div className="mx-auto mt-14 grid max-w-5xl gap-8 md:grid-cols-2 lg:grid-cols-3" style={AI_LIVE ? undefined : { maxWidth: 820, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
          {plans.map((plan) => (
            <div
              key={plan.name}
              className={`surface-card relative p-8 ${
                plan.popular ? `border-[var(--brand)] ring-2 ring-[var(--brand)]/20 ${AI_LIVE ? 'md:col-span-2 lg:col-span-1' : ''}` : ''
              }`}
            >
              {plan.popular && (
                <span className="lc-badge absolute -top-3 left-1/2 -translate-x-1/2 !bg-[var(--brand)] !text-white">
                  {AI_LIVE ? 'Most popular' : 'Next version'}
                </span>
              )}
              <h3 className="text-lg font-bold text-[var(--text-primary)]">{plan.name}</h3>
              <div className="mt-3 flex items-baseline gap-1">
                <span className="text-4xl font-bold text-[var(--text-primary)]">{plan.price}</span>
                {plan.period && (
                  <span className="text-sm font-semibold text-[var(--text-muted)]">/ {plan.period}</span>
                )}
              </div>
              <p className="mt-3 text-sm font-semibold text-[var(--text-secondary)]">{plan.desc}</p>
              <ul className="mt-6 space-y-3">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5 text-sm font-semibold text-[var(--text-primary)]">
                    <span className="mt-0.5 text-[var(--brand)]">+</span>
                    {f}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => (plan.guest ? tryExamAsGuest() : isLoggedIn ? window.location.assign(APP_URL) : openAuth('register'))}
                className={`mt-8 w-full ${plan.popular ? 'btn-primary' : 'btn-secondary'}`}
              >
                {plan.cta}
              </button>
            </div>
          ))}
        </div>

        {AI_LIVE && <p className="mx-auto mt-8 max-w-2xl text-center text-xs font-semibold text-[var(--text-muted)]">
          AI credits renew monthly. Speaking costs {AI_CREDIT_COSTS.speaking} credits · vocab quiz{' '}
          {AI_CREDIT_COSTS.vocabQuiz} · listening game {AI_CREDIT_COSTS.listeningGame} · writing{' '}
          {AI_CREDIT_COSTS.writing} · personalized exams {AI_CREDIT_COSTS.personalizedExam} (Pro only).
          Sample demos never use your quota.
        </p>}
      </Container>
    </section>
  );
}
