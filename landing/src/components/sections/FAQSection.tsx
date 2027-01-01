'use client';

import { useState } from 'react';
import { AI_CREDIT_COSTS, AI_LIVE, PLAN_PRICING } from '@/lib/constants';
import { Container } from '@/components/ui/Container';

const LIVE_FAQS = [
  {
    q: 'Do I need an account to start?',
    a: `No. Start the 5-minute product demo to experience the product without an account. Create a free account afterward to save vocabulary, exam history, and readiness tracking — plus ${PLAN_PRICING.free.examsPerMonth} official mock exams and ${PLAN_PRICING.free.aiCreditsPerMonth} AI credits per month on one certification.`,
  },
  {
    q: 'What is the difference between a practice exam and a personalized exam?',
    a: `A practice exam is a general mock test on an official topic — your baseline assessment. A personalized exam is generated from vocabulary you saved during practice and targets only your weak words. Personalized exams require Pro (${AI_CREDIT_COSTS.personalizedExam} AI credits each).`,
  },
  {
    q: 'What can I do with free AI credits?',
    a: `Free accounts get ${PLAN_PRICING.free.aiCreditsPerMonth} AI credits every month — not just the first month. Use them for AI vocab quizzes (2 credits), speaking practice (2), basic writing feedback (1), and the listening game (2). Personalized exams and grammar coaching stay Pro-only.`,
  },
  {
    q: 'Which certifications are available?',
    a: 'LexiCoil currently offers Goethe B1 and Cambridge B1. Free includes one of those certifications; Pro and Pro Max include both.',
  },
  {
    q: 'How many exams can I generate?',
    a: `Free: ${PLAN_PRICING.free.examsPerMonth} official mocks/month on one certification, plus ${PLAN_PRICING.free.poolPreview} pool exams as a preview. Pro is ${PLAN_PRICING.pro.priceLabel}/month (${PLAN_PRICING.pro.examsPerMonth} exams, ${PLAN_PRICING.pro.aiCreditsPerMonth} AI credits). Pro Max is ${PLAN_PRICING.proMax.priceLabel}/month with ${PLAN_PRICING.proMax.aiCreditsPerMonth} AI credits. Retakes and sample demos never count against quota.`,
  },
  {
    q: 'Does LexiCoil replace Goethe or Cambridge materials?',
    a: 'No — it complements them. Use official Modellsätze for familiarity, then use LexiCoil to target vocabulary you personally struggle with.',
  },
];

const BETA_FAQS = [
  {
    q: 'Do I need an account to start?',
    a: 'No. Start the 5-minute product demo without an account — it does not use your monthly quota. The beta itself is invite-only for the first 50 users; with an invite code you can create a free account to save vocabulary, exam history and readiness tracking.',
  },
  {
    q: 'What does “beta” mean?',
    a: 'LexiCoil is free while we test it. Writing and speaking are checked automatically with fixed rules, without AI. They catch common mistakes, not all of them, so scores are only a guide.',
  },
  {
    q: 'When can I get Pro?',
    a: 'Pro opens with the next version, which adds an AI tutor: detailed corrections, a speaking partner that answers you and exams built from your vocabulary. It is not on sale during the beta.',
  },
  {
    q: 'Which certifications are available?',
    a: 'Goethe B1 and Cambridge B1. The free beta includes both in the same account: 10 mock exams per month across both certifications, and retakes do not count.',
  },
  LIVE_FAQS[LIVE_FAQS.length - 1],
];
const FAQS = AI_LIVE ? LIVE_FAQS : BETA_FAQS;

export function FAQSection() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="section-pad">
      <Container>
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-3xl tracking-tight text-[var(--text-primary)] md:text-4xl lg:text-5xl">
            Frequently asked questions
          </h2>
        </div>

        <div className="surface-card mx-auto mt-12 max-w-3xl divide-y divide-[var(--border)]">
          {FAQS.map((item, i) => (
            <div key={item.q}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left"
                onClick={() => setOpen(open === i ? null : i)}
                aria-expanded={open === i}
              >
                <span className="font-semibold text-[var(--text-primary)]">{item.q}</span>
                <span className="shrink-0 text-[var(--text-muted)]">{open === i ? '−' : '+'}</span>
              </button>
              {open === i && (
                <div className="px-6 pb-5 text-sm font-semibold leading-relaxed text-[var(--text-secondary)]">
                  {item.a}
                </div>
              )}
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}
