'use client';

import { useState, useEffect, Suspense } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, LogIn, ShieldCheck } from 'lucide-react';
import '../landing.css';

function safeReturnPath(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

function LoginForm() {
  const { login, completeTotpLogin, user, loading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const afterLoginPath = safeReturnPath(searchParams.get('returnTo'));

  // Already logged in → redirect to dashboard or returnTo
  useEffect(() => {
    if (!authLoading && user) router.replace(afterLoginPath || '/');
  }, [user, authLoading, router, afterLoginPath]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // 2FA state
  const [totpPending, setTotpPending] = useState(false);
  const [tempToken, setTempToken] = useState('');
  const [totpCode, setTotpCode] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      router.push(afterLoginPath || '/');
    } catch (err) {
      if (err instanceof Error && err.message === '2FA_REQUIRED') {
        const t = (err as Error & { temp_token?: string }).temp_token ?? '';
        setTempToken(t);
        setTotpPending(true);
      } else {
        setError(err instanceof Error ? err.message : 'Login failed');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await completeTotpLogin(tempToken, totpCode);
      router.push(afterLoginPath || '/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid code');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="landing-page min-h-screen flex flex-col items-center justify-center relative py-12 px-4 overflow-hidden">
      {/* Background glow matching the landing page */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[350px] bg-[radial-gradient(ellipse_at_top,_var(--landing-purple-glow)_0%,_transparent_70%)] pointer-events-none z-0" />
      
      <div className="w-full max-w-[400px] relative z-10">
        <div className="text-center mb-8">
          <div className="flex items-center justify-center gap-2.5 mb-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--landing-purple)] flex items-center justify-center font-bold text-white shadow-[0_0_20px_var(--landing-purple-glow)]">
              M
            </div>
            <span className="text-xl font-bold tracking-tight text-[var(--landing-text-primary)]">
              MaverNote
            </span>
          </div>
          <p className="text-[14px] text-[var(--landing-text-muted)] mt-1">
            {totpPending ? 'Two-factor authentication' : 'Sign in to your account'}
          </p>
        </div>

        {totpPending ? (
          <form 
            onSubmit={handleTotpSubmit} 
            className="rounded-2xl border border-[var(--landing-border)] bg-[var(--landing-bg-card)] p-6 space-y-4 shadow-[0_8px_32px_rgba(0,0,0,0.4)] backdrop-blur-md"
          >
            {error && (
              <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-3 text-[13px] text-red-400">
                {error}
              </div>
            )}
            <div className="flex items-center gap-2 text-[13px] text-[var(--landing-text-secondary)]">
              <ShieldCheck size={16} className="text-[var(--landing-purple-light)]" />
              Enter the 6-digit code from your authenticator app.
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--landing-text-muted)] mb-1.5">Authenticator code</label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9 ]*"
                maxLength={7}
                autoFocus
                value={totpCode}
                onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full rounded-lg border border-[var(--landing-border)] bg-[rgba(255,255,255,0.03)] px-3 py-2.5 text-[18px] text-center tracking-widest outline-none text-[var(--landing-text-primary)] focus:border-[var(--landing-purple)] focus:ring-2 focus:ring-[var(--landing-purple-glow)] transition-all"
              />
            </div>
            <button
              type="submit"
              disabled={loading || totpCode.length < 6}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[var(--landing-purple)] to-[var(--landing-purple-light)] text-white font-semibold text-[14px] py-2.5 hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-50 shadow-[0_4px_20px_rgba(120,8,255,0.3)]"
            >
              {loading ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" /> : <ShieldCheck size={16} />}
              {loading ? 'Verifying…' : 'Verify'}
            </button>
            <button 
              type="button" 
              onClick={() => { setTotpPending(false); setError(''); setTotpCode(''); }} 
              className="w-full text-center text-[13px] text-[var(--landing-text-dim)] hover:text-[var(--landing-text-secondary)] transition-colors"
            >
              ← Back to login
            </button>
          </form>
        ) : (
          <form 
            onSubmit={handleSubmit} 
            className="rounded-2xl border border-[var(--landing-border)] bg-[var(--landing-bg-card)] p-6 space-y-4 shadow-[0_8px_32px_rgba(0,0,0,0.4)] backdrop-blur-md"
          >
            {error && (
              <div className="rounded-lg bg-red-950/40 border border-red-800/60 px-4 py-3 text-[13px] text-red-400">
                {error}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--landing-text-muted)] mb-1.5">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
                className="w-full rounded-lg border border-[var(--landing-border)] bg-[rgba(255,255,255,0.03)] px-3 py-2.5 text-[14px] outline-none text-[var(--landing-text-primary)] focus:border-[var(--landing-purple)] focus:ring-2 focus:ring-[var(--landing-purple-glow)] transition-all"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--landing-text-muted)]">Password</label>
                <Link href="/forgot-password" className="text-[12px] text-[var(--landing-purple-light)] hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[var(--landing-border)] bg-[rgba(255,255,255,0.03)] px-3 py-2.5 text-[14px] outline-none text-[var(--landing-text-primary)] focus:border-[var(--landing-purple)] focus:ring-2 focus:ring-[var(--landing-purple-glow)] transition-all pr-10"
                  placeholder="••••••••"
                />
                <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--landing-text-dim)] hover:text-[var(--landing-text-secondary)] transition-colors">
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[var(--landing-purple)] to-[var(--landing-purple-light)] text-white font-semibold text-[14px] py-2.5 hover:opacity-90 active:scale-[0.99] transition-all disabled:opacity-50 shadow-[0_4px_20px_rgba(120,8,255,0.3)]"
            >
              {loading ? (
                <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" />
              ) : (
                <LogIn size={16} />
              )}
              {loading ? 'Signing in...' : 'Sign in'}
            </button>

            <p className="text-center text-[13px] text-[var(--landing-text-muted)]">
              Don&apos;t have an account?{' '}
              <Link
                href={afterLoginPath ? `/register?returnTo=${encodeURIComponent(afterLoginPath)}` : '/register'}
                className="font-semibold text-[var(--landing-purple-light)] hover:underline"
              >
                Register
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={(
        <div className="landing-page min-h-screen flex items-center justify-center relative py-12 px-4 overflow-hidden">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[350px] bg-[radial-gradient(ellipse_at_top,_var(--landing-purple-glow)_0%,_transparent_70%)] pointer-events-none z-0" />
          <p className="text-[14px] text-[var(--landing-text-muted)] relative z-10">Loading…</p>
        </div>
      )}
    >
      <LoginForm />
    </Suspense>
  );
}
