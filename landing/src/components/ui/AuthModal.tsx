'use client';

import Image from 'next/image';
import { FormEvent, useEffect, useState } from 'react';
import { AI_LIVE, APP_URL, LIVE_EXAMS, PLAN_PRICING } from '@/lib/constants';
import {
  AuthError,
  forgotPassword,
  loginWithEmail,
  registerWithEmail,
  rememberInviteCode,
  signInWithGoogle,
} from '@/lib/landingAuth';
import { tryExamAsGuest } from '@/lib/tryExam';

type LcAnalyticsWindow = Window & {
  LcAnalytics?: {
    trackSignupStarted: (input: Record<string, string>) => boolean;
    trackSignupCompleted: (input: Record<string, string>) => boolean;
  };
};
function trackSignup(method: 'trackSignupStarted' | 'trackSignupCompleted', combo: { lang: string; level: string }) {
  const input = { lang: combo.lang, level: combo.level, surface: 'landing' };
  let tries = 0;
  const attempt = () => {
    if ((window as LcAnalyticsWindow).LcAnalytics?.[method]?.(input)) return;
    if (++tries < 40) window.setTimeout(attempt, 500);
  };
  attempt();
}

export type AuthMode = 'login' | 'register' | 'forgot';

type Props = {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: AuthMode;
};

export function AuthModal({ isOpen, onClose, initialMode = 'login' }: Props) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [name, setName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [askInvite, setAskInvite] = useState(false);
  const [offers, setOffers] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [registerCombo, setRegisterCombo] = useState<{ lang: string; level: string }>(LIVE_EXAMS[0]);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError('');
      setMessage('');
      setPendingEmail('');
      setPassword2('');
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const goPortal = () => {
    onClose();
    window.location.href = APP_URL;
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (mode === 'register' && password !== password2) {
      setError('The two passwords are not the same.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'forgot') {
        await forgotPassword(email);
        setMessage('If that email exists, you will receive reset instructions shortly.');
        setLoading(false);
        return;
      }

      if (mode === 'register') {
        trackSignup('trackSignupStarted', registerCombo);
        rememberInviteCode(inviteCode);
        const result = await registerWithEmail(name, email, password, registerCombo, inviteCode.trim(), offers);
        if (result.pendingConfirmation) {
          setPendingEmail(result.email);
          setMessage(`We sent a confirmation link to ${result.email}. Check your inbox and spam folder.`);
          setLoading(false);
          return;
        }
        trackSignup('trackSignupCompleted', registerCombo);
        goPortal();
        return;
      }

      await loginWithEmail(email, password, inviteCode.trim());
      goPortal();
    } catch (err) {
      if (err instanceof AuthError && err.code === 'email_taken') setMode('login');
      if (err instanceof AuthError && err.code === 'beta_invite_required') setAskInvite(true);
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  const onGoogle = async () => {
    setError('');
    setLoading(true);
    try {
      rememberInviteCode(inviteCode);
      await signInWithGoogle(mode === 'register' && offers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
      setLoading(false);
    }
  };

  const continueGuest = () => {
    onClose();
    tryExamAsGuest();
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'forgot' ? 'Reset your password' : mode === 'register' ? 'Create your LexiCoil account' : 'Sign in to LexiCoil'}
    >
      <button
        type="button"
        className="absolute inset-0 bg-[rgba(15,23,42,0.55)] backdrop-blur-[14px]"
        onClick={onClose}
        aria-label="Close"
      />
      <div className="animate-scale-in relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-[20px] border border-[var(--border)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] sm:p-8">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-xl text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          ×
        </button>
        <div className="mb-6 flex flex-col items-center text-center">
          <Image src="/assets/brand/icon.png" alt="" width={48} height={48} className="mb-3" />
          <h2 className="font-display text-2xl font-bold text-[var(--text-primary)]">LexiCoil</h2>
          <p className="mt-1 text-xs font-semibold tracking-[0.14em] text-[var(--text-muted)]">
            EVERY MISTAKE BECOMES YOUR NEXT LESSON.
          </p>
        </div>

        {mode === 'forgot' && !pendingEmail && (
          <div className="mb-5 text-center">
            <h3 className="text-lg font-bold text-[var(--text-primary)]">Reset your password</h3>
            <p className="mt-1 text-sm font-semibold leading-relaxed text-[var(--text-secondary)]">
              Write the email of your account. We will send you a link to choose a new password.
            </p>
          </div>
        )}

        {mode !== 'forgot' && !pendingEmail && (
          <div className="mb-5 flex rounded-xl bg-[var(--bg-elevated)] p-1">
            {(['login', 'register'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setMode(tab);
                  setError('');
                  setMessage('');
                  setPendingEmail('');
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                  mode === tab
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {tab === 'login' ? 'Sign in' : 'Register'}
              </button>
            ))}
          </div>
        )}

        {pendingEmail ? (
          <div className="space-y-4 text-center">
            <p className="text-sm font-semibold leading-relaxed text-[var(--text-secondary)]">
              {message}
            </p>
            <button
              type="button"
              className="btn-secondary w-full"
              onClick={() => {
                setPendingEmail('');
                setMessage('');
                setMode('login');
              }}
            >
              Back to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-3">
            {mode === 'register' && (
              <>
                <input
                  className="auth-input"
                  type="text"
                  placeholder="Your name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                />
                {!AI_LIVE && (
                  <input
                    className="auth-input"
                    type="text"
                    placeholder="Beta invite code"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    autoComplete="off"
                  />
                )}
                <p className="text-xs font-semibold text-[var(--text-muted)]">
                  {AI_LIVE ? 'Your exam (Free: one certification)' : 'Start with (beta includes Goethe B1 and Cambridge B1)'}
                </p>
                <select
                  className="auth-input"
                  aria-label="Certification and level"
                  value={`${registerCombo.lang}:${registerCombo.level}`}
                  onChange={(e) => {
                    const [lang, level] = e.target.value.split(':');
                    setRegisterCombo({ lang, level });
                  }}
                >
                  <option value="de:B1">Goethe B1</option>
                  <option value="en:B1">Cambridge B1</option>
                </select>
                <p className="text-xs font-semibold text-[var(--text-muted)]">
                  {AI_LIVE
                    ? 'Free includes one certification: Goethe B1 or Cambridge B1. Pro and Pro Max include both.'
                    : 'Free beta for the first 50 invited users: both certifications in the same account, without AI. Pro is not on sale yet.'}
                </p>
                {AI_LIVE && (
                  <p className="text-xs font-semibold text-[var(--text-muted)]">
                    {PLAN_PRICING.free.examsPerMonth} official mock exams/month ·{' '}
                    {PLAN_PRICING.free.aiCreditsPerMonth} AI credits/month ·{' '}
                    {PLAN_PRICING.free.poolPreview} curated pool exams as a preview.
                  </p>
                )}
              </>
            )}
            <input
              className="auth-input"
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
            {mode !== 'forgot' && (
              <input
                className="auth-input"
                type="password"
                placeholder="Password (min 6 characters)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
            )}

            {mode === 'login' && askInvite && (
              <input
                className="auth-input"
                type="text"
                placeholder="Beta invite code"
                aria-label="Beta invite code"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                autoComplete="off"
              />
            )}

            {mode === 'register' && (
              <>
                <input
                  className="auth-input"
                  type="password"
                  placeholder="Repeat password"
                  aria-label="Repeat password"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                />
                <label className="flex cursor-pointer items-start gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                  <input type="checkbox" className="mt-0.5" checked={offers} onChange={(e) => setOffers(e.target.checked)} />
                  <span>Send me news and offers from LexiCoil by email (optional). I can turn this off at any time in my account menu.</span>
                </label>
                <p className="text-xs font-semibold text-[var(--text-muted)]">
                  By creating an account you accept the{' '}
                  <a href="/terms" target="_blank" className="underline">Terms</a> and the{' '}
                  <a href="/privacy" target="_blank" className="underline">Privacy Policy</a>.
                </p>
              </>
            )}

            {error && <p className="text-sm text-red-500">{error}</p>}
            {message && !pendingEmail && <p className="text-sm text-[var(--brand)]">{message}</p>}

            <button type="submit" disabled={loading} className="btn-primary w-full">
              {loading
                ? 'Please wait...'
                : mode === 'forgot'
                  ? 'Send reset link'
                  : mode === 'register'
                    ? 'Create account'
                    : 'Sign in'}
            </button>
          </form>
        )}

        {!pendingEmail && mode === 'login' && (
          <button
            type="button"
            className="mt-3 w-full text-center text-sm text-[var(--text-secondary)] hover:text-[var(--brand)]"
            onClick={() => {
              setMode('forgot');
              setError('');
              setMessage('');
            }}
          >
            Forgot password?
          </button>
        )}

        {!pendingEmail && mode === 'forgot' && (
          <button
            type="button"
            className="mt-3 w-full text-center text-sm text-[var(--brand)]"
            onClick={() => setMode('login')}
          >
            Back to sign in
          </button>
        )}

        {!pendingEmail && (
          <>
            <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-muted)]">
              <span className="h-px flex-1 bg-[var(--border)]" />
              OR
              <span className="h-px flex-1 bg-[var(--border)]" />
            </div>

            <button
              type="button"
              onClick={onGoogle}
              disabled={loading}
              className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-surface)] disabled:opacity-60"
            >
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z"
                />
                <path
                  fill="#34A853"
                  d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332C2.438 15.983 5.482 18 9 18z"
                />
                <path
                  fill="#FBBC05"
                  d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"
                />
                <path
                  fill="#EA4335"
                  d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0 5.482 0 2.438 2.017.957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58z"
                />
              </svg>
              Continue with Google
            </button>

            <button type="button" onClick={continueGuest} className="btn-secondary mt-3 w-full">
              Try 5-minute product demo
            </button>
            <p className="mt-3 text-center text-xs font-semibold text-[var(--text-muted)]">
              No account needed. A short sample of the exam, about 5 minutes.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
