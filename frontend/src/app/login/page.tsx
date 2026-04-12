'use client';

import { useState, useEffect, Suspense } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, LogIn, ShieldCheck } from 'lucide-react';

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
    <div className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
      <div className="w-full max-w-[400px]">
        <div className="text-center mb-8">
          <h1 className="text-[28px] font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            MaverNote
          </h1>
          <p className="text-[14px] mt-2" style={{ color: 'var(--text-tertiary)' }}>
            {totpPending ? 'Two-factor authentication' : 'Sign in to your account'}
          </p>
        </div>

        {totpPending ? (
          <form onSubmit={handleTotpSubmit} className="rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-6 space-y-4" style={{ boxShadow: '0 2px 8px color-mix(in srgb, var(--text-primary) 6%, transparent)' }}>
            {error && (
              <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-[13px] text-red-700 dark:text-red-300">
                {error}
              </div>
            )}
            <div className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              <ShieldCheck size={16} className="text-blue-500" />
              Enter the 6-digit code from your authenticator app.
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Authenticator code</label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9 ]*"
                maxLength={7}
                autoFocus
                value={totpCode}
                onChange={e => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2.5 text-[18px] text-center tracking-widest outline-none focus:ring-2 focus:ring-[var(--primary)] transition-shadow"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
            <button
              type="submit"
              disabled={loading || totpCode.length < 6}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--primary)] text-white font-medium text-[14px] py-2.5 hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {loading ? <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" /> : <ShieldCheck size={16} />}
              {loading ? 'Verifying…' : 'Verify'}
            </button>
            <button type="button" onClick={() => { setTotpPending(false); setError(''); setTotpCode(''); }} className="w-full text-center text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
              ← Back to login
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-6 space-y-4" style={{ boxShadow: '0 2px 8px color-mix(in srgb, var(--text-primary) 6%, transparent)' }}>
            {error && (
              <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-[13px] text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div>
              <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2.5 text-[14px] outline-none focus:ring-2 focus:ring-[var(--primary)] transition-shadow"
                style={{ color: 'var(--text-primary)' }}
                placeholder="you@example.com"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>Password</label>
                <Link href="/forgot-password" className="text-[12px] text-[var(--primary)] hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2.5 text-[14px] outline-none focus:ring-2 focus:ring-[var(--primary)] transition-shadow pr-10"
                  style={{ color: 'var(--text-primary)' }}
                  placeholder="••••••••"
                />
                <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-tertiary)' }}>
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[var(--primary)] text-white font-medium text-[14px] py-2.5 hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {loading ? (
                <span className="animate-spin h-4 w-4 border-2 border-white border-t-transparent rounded-full" />
              ) : (
                <LogIn size={16} />
              )}
              {loading ? 'Signing in...' : 'Sign in'}
            </button>

            <p className="text-center text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
              Don&apos;t have an account?{' '}
              <Link
                href={afterLoginPath ? `/register?returnTo=${encodeURIComponent(afterLoginPath)}` : '/register'}
                className="font-medium text-[var(--primary)] hover:underline"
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
        <div className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
          <p className="text-[14px]" style={{ color: 'var(--text-tertiary)' }}>Loading…</p>
        </div>
      )}
    >
      <LoginForm />
    </Suspense>
  );
}
