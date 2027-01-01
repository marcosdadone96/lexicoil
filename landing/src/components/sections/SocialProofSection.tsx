import { AI_LIVE, EXAM_FORMATS } from '@/lib/constants';
import { Container } from '@/components/ui/Container';

const PRODUCT_FACTS = [
  {
    title: 'Goethe and Cambridge live',
    desc: AI_LIVE ? 'Full mock exams, vocabulary deck, and AI credits on Goethe B1 and Cambridge B1.' : 'Full mock exams and vocabulary deck for Goethe B1 and Cambridge B1.',
  },
  {
    title: 'Four skills',
    desc: 'Reading, listening, writing, and speaking in official exam format.',
  },
  {
    title: 'Adaptive practice',
    desc: AI_LIVE ? 'Save words you miss; practice with AI credits on Free, or generate personalized mock exams on Pro.' : 'Save the words you miss and practise them with quizzes and drills.',
  },
  {
    title: 'Sample demo',
    desc: 'Try a static sample exam free — no login, and it does not use your monthly quota.',
  },
];

export function SocialProofSection() {
  return (
    <section className="border-y border-[var(--border)] bg-[var(--bg-elevated)]/40">
      <Container className="py-12 md:py-14">
        <p className="mb-3 text-center text-xs font-semibold uppercase tracking-widest text-[var(--brand)]">
          Live · Goethe B1 · Cambridge B1
        </p>
        <p className="mx-auto mb-10 max-w-xl text-center text-sm font-semibold text-[var(--text-secondary)]">
          Built for official language certifications — Goethe B1 and Cambridge B1 are live.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
          {EXAM_FORMATS.map((name) => (
            <span key={name} className="text-sm font-semibold text-[var(--text-muted)] md:text-base">
              {name}
            </span>
          ))}
        </div>

        <div className="mx-auto mt-12 grid max-w-4xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PRODUCT_FACTS.map((item) => (
            <div key={item.title} className="surface-card p-5 text-center">
              <p className="text-sm font-bold text-[var(--text-primary)]">{item.title}</p>
              <p className="mt-2 text-xs font-semibold leading-relaxed text-[var(--text-secondary)]">
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </Container>
    </section>
  );
}
