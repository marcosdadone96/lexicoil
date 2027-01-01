type SupabaseAuthClient = {
  auth: {
    getSession: () => Promise<{
      data: { session?: { access_token?: string } | null };
      error: { message?: string } | null;
    }>;
    signInWithPassword: (args: { email: string; password: string }) => Promise<{
      data: { session?: { access_token?: string } | null };
      error: { message?: string } | null;
    }>;
    signUp: (args: {
      email: string;
      password: string;
      options?: { data?: Record<string, string | boolean>; emailRedirectTo?: string };
    }) => Promise<{
      data: { session?: { access_token?: string } | null; user?: { identities?: unknown[] } | null };
      error: { message?: string } | null;
    }>;
    signOut: (opts?: { scope?: 'local' | 'global' | 'others' }) => Promise<unknown>;
    signInWithOAuth: (args: {
      provider: 'google';
      options?: { redirectTo?: string; queryParams?: Record<string, string> };
    }) => Promise<{ error: { message?: string } | null }>;
    resetPasswordForEmail: (
      email: string,
      options?: { redirectTo?: string },
    ) => Promise<{ error: { message?: string } | null }>;
  };
};

type CreateClientFn = (
  url: string,
  key: string,
  options?: Record<string, unknown>,
) => SupabaseAuthClient;

const TOKEN_KEY = 'lc_token';
const USER_KEY = 'lc_user';
const GUEST_KEY = 'lc_guest';
const SUPABASE_STORAGE_KEY = 'lc-supabase-auth';
const SUPABASE_ESM = 'https://esm.sh/@supabase/supabase-js@2.49.8';

function clearLegacyToken() {
  localStorage.removeItem(TOKEN_KEY);
}

function legacyToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

/** Transitional: Bearer only when legacy localStorage token exists; cookie is primary. */
function authHeaders(extra: Record<string, string> = {}) {
  const h: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
  const legacy = legacyToken();
  if (legacy) h.Authorization = `Bearer ${legacy}`;
  return h;
}

function apiFetch(url: string, options: RequestInit = {}) {
  return fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...authHeaders(),
      ...(options.headers as Record<string, string> | undefined),
    },
  });
}

declare global {
  interface Window {
    __lcCreateClient?: CreateClientFn;
  }
}

type AuthConfig = {
  enabled: boolean;
  supabase: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
};

let configCache: AuthConfig | null = null;
let supabaseClient: SupabaseAuthClient | null = null;
let createClientFn: CreateClientFn | null = null;

function origin() {
  if (typeof window === 'undefined') return 'https://lexicoil.com';
  return window.location.origin.replace(/\/$/, '');
}

function appRedirectUrl() {
  return `${origin()}/app.html`;
}

function emailRedirectUrl() {
  return `${origin()}/confirmacion`;
}

/** Load Supabase without eval (CSP blocks unsafe-eval on lexicoil.com). */
async function loadCreateClient(): Promise<CreateClientFn> {
  if (createClientFn) return createClientFn;
  if (typeof window === 'undefined') {
    throw new Error('Authentication is only available in the browser.');
  }
  if (window.__lcCreateClient) {
    createClientFn = window.__lcCreateClient;
    return createClientFn;
  }
  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      window.removeEventListener('lc-supabase-ready', onReady);
      resolve();
    };
    window.addEventListener('lc-supabase-ready', onReady);
    const s = document.createElement('script');
    s.type = 'module';
    s.textContent = `import { createClient } from "${SUPABASE_ESM}";window.__lcCreateClient=createClient;window.dispatchEvent(new Event("lc-supabase-ready"));`;
    s.onerror = () => {
      window.removeEventListener('lc-supabase-ready', onReady);
      reject(new Error('Could not load authentication SDK.'));
    };
    document.head.appendChild(s);
  });
  if (!window.__lcCreateClient) {
    throw new Error('Could not load authentication SDK.');
  }
  createClientFn = window.__lcCreateClient;
  return createClientFn;
}

async function getAuthConfig(): Promise<AuthConfig> {
  if (configCache) return configCache;
  const res = await fetch('/.netlify/functions/auth-config');
  const data = await res.json().catch(() => ({}));
  configCache = {
    enabled: Boolean(data.enabled),
    supabase: Boolean(data.supabase),
    supabaseUrl: String(data.supabaseUrl || ''),
    supabaseAnonKey: String(data.supabaseAnonKey || ''),
  };
  return configCache;
}

/** Only call when the user explicitly signs in/out — not on passive landing page load. */
async function getSupabase(): Promise<SupabaseAuthClient | null> {
  const cfg = await getAuthConfig();
  if (!cfg.supabase || !cfg.supabaseUrl || !cfg.supabaseAnonKey) return null;
  if (!supabaseClient) {
    const createClient = await loadCreateClient();
    supabaseClient = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
        storageKey: SUPABASE_STORAGE_KEY,
        storage: typeof window !== 'undefined' ? window.localStorage : undefined,
      },
    });
  }
  return supabaseClient;
}

function mapAuthError(code?: string) {
  const map: Record<string, string> = {
    email_taken: 'You already have an account with this email. Sign in, or use "Forgot password?".',
    bad_credentials: 'Invalid email or password.',
    email_not_confirmed: 'Please confirm your email before signing in.',
    too_many_registrations: 'Too many accounts created from this network. Try again tomorrow.',
    invalid_fields: 'Fill all fields correctly.',
    auth_not_configured: 'Accounts are not configured on the server yet.',
    supabase_not_configured: 'Supabase is not configured on the server yet.',
    invalid_supabase_session: 'Session expired. Please sign in again.',
    too_many_attempts: 'Too many attempts. Wait 15 minutes.',
    beta_invite_required: 'This beta is invite-only. Check your invite code and try again.',
    beta_full: 'The beta is full (50 places). Thanks for your interest.',
    beta_not_configured: 'Beta registration is not open yet. Try again later.',
    auth_service_unavailable: 'Sign-in service is temporarily unavailable. Try again in a few minutes.',
  };
  return (code && map[code]) || 'Authentication failed.';
}

/** Keeps the server code so the form can react to it, not only print it. */
export class AuthError extends Error {
  code: string;
  constructor(code?: string) {
    super(mapAuthError(code));
    this.code = code || '';
  }
}

const INVITE_KEY = 'lc_beta_invite'; // read by the app after the Google round trip

export function rememberInviteCode(code: string) {
  try {
    if (code.trim()) localStorage.setItem(INVITE_KEY, code.trim());
  } catch {
    /* ignore */
  }
}

const OFFERS_KEY = 'lc_marketing_opt_in'; // read by the app after the Google round trip

function rememberOffers(on: boolean) {
  try {
    if (on) localStorage.setItem(OFFERS_KEY, '1');
    else localStorage.removeItem(OFFERS_KEY);
  } catch {
    /* ignore: stays off */
  }
}

function mapSupabaseError(err: { message?: string } | null) {
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('invalid login')) return 'Invalid email or password.';
  if (msg.includes('email not confirmed')) return 'Confirm your email before signing in.';
  if (msg.includes('user already registered')) return 'Email already registered.';
  return err?.message || 'Authentication failed.';
}

export type SessionUser = {
  name?: string;
  email?: string;
  plan?: string;
  guest?: boolean;
  pro?: boolean;
};

export function readCachedUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as SessionUser;
    return user?.email ? user : null;
  } catch {
    return null;
  }
}

/** Read Supabase access token from shared storage without initializing the SDK. */
function readSupabaseAccessToken(): string | null {
  try {
    const raw = localStorage.getItem(SUPABASE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.access_token === 'string') return parsed.access_token;
    const session = parsed.session as { access_token?: string } | undefined;
    if (session?.access_token) return session.access_token;
    const current = parsed.currentSession as { access_token?: string } | undefined;
    if (current?.access_token) return current.access_token;
    return null;
  } catch {
    return null;
  }
}

export function hasStoredSession(): boolean {
  if (localStorage.getItem(GUEST_KEY) === '1') return false;
  return Boolean(readCachedUser() || legacyToken());
}

/** Persist user profile cache only — session JWT lives in HttpOnly cookie. */
export function persistSession(_token: string | null, user?: unknown) {
  clearLegacyToken();
  localStorage.removeItem(GUEST_KEY);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSessionStorage() {
  clearLegacyToken();
  localStorage.removeItem(USER_KEY);
  localStorage.removeItem(GUEST_KEY);
}

async function fetchMeFromServer(): Promise<{ user: SessionUser | null; unauthorized: boolean }> {
  try {
    const res = await apiFetch('/.netlify/functions/auth-me');
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const user = (data.user || data) as SessionUser;
      if (user?.email) {
        persistSession(null, user);
        return { user, unauthorized: false };
      }
    }
    return { user: null, unauthorized: res.status === 401 };
  } catch {
    return { user: null, unauthorized: false };
  }
}

async function fetchMeWithToken(
  token: string,
): Promise<{ user: SessionUser | null; unauthorized: boolean }> {
  try {
    const res = await fetch('/.netlify/functions/auth-me', {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const user = (data.user || data) as SessionUser;
      if (user?.email) {
        persistSession(null, user);
        return { user, unauthorized: false };
      }
    }
    return { user: null, unauthorized: res.status === 401 };
  } catch {
    return { user: null, unauthorized: false };
  }
}

export async function exchangeSupabaseSession(
  accessToken: string,
  combo?: RegisterCombo,
) {
  const res = await apiFetch('/.netlify/functions/auth-supabase-session', {
    method: 'POST',
    body: JSON.stringify({
      access_token: accessToken,
      lang: combo?.lang,
      level: combo?.level,
      inviteCode: (() => { try { return localStorage.getItem(INVITE_KEY) || ''; } catch { return ''; } })(),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AuthError(data.error);
  if (!data.user) throw new Error('No user received');
  persistSession(null, data.user);
  return data;
}

/**
 * Restore session for the marketing site without initializing Supabase listeners.
 * Never clears shared storage — only explicit logout does that.
 */
export async function restoreSession(): Promise<SessionUser | null> {
  if (localStorage.getItem(GUEST_KEY) === '1') return null;

  const cached = readCachedUser();

  const cookieMe = await fetchMeFromServer();
  if (cookieMe.user) return cookieMe.user;
  if (cookieMe.unauthorized) {
    clearSessionStorage();
    return null;
  }

  const token = legacyToken();
  if (token) {
    const { user, unauthorized } = await fetchMeWithToken(token);
    if (user) return user;
    if (unauthorized) {
      clearSessionStorage();
      return null;
    }
    if (cached) return cached;
  }

  const sbAccess = readSupabaseAccessToken();
  if (sbAccess) {
    try {
      const result = await exchangeSupabaseSession(sbAccess);
      return (result.user as SessionUser) || readCachedUser();
    } catch {
      /* keep cached credentials */
    }
  }

  if (cached) return cached;

  return null;
}

export async function logoutSession() {
  try {
    const sb = await getSupabase();
    if (sb) await sb.auth.signOut({ scope: 'local' });
  } catch {
    /* ignore */
  }
  try {
    await apiFetch('/.netlify/functions/auth-logout', { method: 'POST' });
  } catch {
    /* ignore */
  }
  clearSessionStorage();
}

export async function loginWithEmail(email: string, password: string, inviteCode?: string) {
  const em = email.trim().toLowerCase();

  // Server-side login (Netlify Blobs + Supabase grant) — same path as the app shell.
  // Avoids direct browser → Supabase calls that fail on some mobile networks / ITP.
  const res = await apiFetch('/.netlify/functions/auth-login', {
    method: 'POST',
    body: JSON.stringify({ email: em, password, inviteCode: inviteCode || '' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AuthError(data.error);
  if (!data.user) throw new Error('Authentication failed.');
  persistSession(null, data.user);
  return data;
}

export type RegisterResult =
  | { pendingConfirmation: true; email: string }
  | { pendingConfirmation?: false };

export type RegisterCombo = { lang: string; level: string };

export async function registerWithEmail(
  name: string,
  email: string,
  password: string,
  combo?: RegisterCombo,
  inviteCode?: string,
  marketingOptIn = false,
): Promise<RegisterResult> {
  rememberOffers(false); // an abandoned Google attempt must not opt this person in
  const em = email.trim().toLowerCase();
  const lang = combo?.lang || 'de';
  const level = combo?.level || 'B1';
  const cfg = await getAuthConfig();

  if (cfg.supabase) {
    const sb = await getSupabase();
    if (!sb) throw new Error('Could not connect to authentication service.');
    // Supabase sign-up does not know the code: check it before creating the identity.
    const check = await apiFetch('/.netlify/functions/auth-invite-check', {
      method: 'POST',
      body: JSON.stringify({ email: em, inviteCode: inviteCode || '' }),
    });
    if (!check.ok) {
      const failed = await check.json().catch(() => ({}));
      throw new AuthError(failed.error);
    }
    const { data, error } = await sb.auth.signUp({
      email: em,
      password,
      options: {
        data: {
          full_name: name.trim(),
          free_combo_lang: lang,
          free_combo_level: level,
          beta_invite_code: inviteCode || '',
          marketing_opt_in: marketingOptIn,
        },
        emailRedirectTo: emailRedirectUrl(),
      },
    });
    if (error) throw new Error(mapSupabaseError(error));
    // Confirmed address: Supabase answers 200 with no identities and sends no email.
    if (!data.session && Array.isArray(data.user?.identities) && !data.user.identities.length) {
      throw new AuthError('email_taken');
    }
    if (data.session?.access_token) {
      await exchangeSupabaseSession(data.session.access_token);
      return {};
    }
    try {
      await sb.auth.signOut({ scope: 'local' });
    } catch {
      /* ignore */
    }
    return { pendingConfirmation: true, email: em };
  }

  const res = await apiFetch('/.netlify/functions/auth-register', {
    method: 'POST',
    body: JSON.stringify({ name: name.trim(), email: em, password, lang, level, inviteCode: inviteCode || '', marketingOptIn }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AuthError(data.error);
  if (data.pendingConfirmation) {
    return { pendingConfirmation: true, email: data.email || em };
  }
  if (!data.user) throw new Error('Registration failed.');
  persistSession(null, data.user);
  return {};
}

export async function signInWithGoogle(marketingOptIn = false) {
  rememberOffers(marketingOptIn);
  const cfg = await getAuthConfig();
  if (!cfg.supabase) throw new Error('Google sign-in is not configured on the server.');
  const sb = await getSupabase();
  if (!sb) throw new Error('Could not connect to authentication service.');
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: appRedirectUrl(),
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw new Error(mapSupabaseError(error));
}

export async function forgotPassword(email: string) {
  const em = email.trim().toLowerCase();
  if (!em) throw new Error('Enter your email address.');
  const cfg = await getAuthConfig();

  if (cfg.supabase) {
    const sb = await getSupabase();
    if (!sb) throw new Error('Could not connect to authentication service.');
    const { error } = await sb.auth.resetPasswordForEmail(em, {
      redirectTo: `${emailRedirectUrl()}?type=recovery`,
    });
    if (error) throw new Error(mapSupabaseError(error));
    return;
  }

  const res = await fetch('/.netlify/functions/auth-forgot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: em }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new AuthError(data.error);
  }
}
