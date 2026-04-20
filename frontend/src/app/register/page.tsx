'use client';

import { useState, useEffect, Suspense } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, UserPlus, CheckCircle } from 'lucide-react';

function safeReturnPath(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
  return raw;
}

function RegisterForm() {
  const { register, user, loading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const afterRegisterPath = safeReturnPath(searchParams.get('returnTo'));

  // Already logged in → redirect to dashboard or returnTo
  useEffect(() => {
    if (!authLoading && user) router.replace(afterRegisterPath || '/');
  }, [user, authLoading, router, afterRegisterPath]);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const loginHref = afterRegisterPath
    ? `/login?returnTo=${encodeURIComponent(afterRegisterPath)}`
    : '/login';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const msg = await register(email, password, name);
      setSuccess(msg || 'Account created! Waiting for admin to approve your access.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
        <div className="w-full max-w-[400px] text-center">
          <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-8 space-y-4" style={{ boxShadow: '0 2px 8px color-mix(in srgb, var(--text-primary) 6%, transparent)' }}>
            <CheckCircle size={48} className="mx-auto text-green-500" />
            <h2 className="text-[18px] font-semibold" style={{ color: 'var(--text-primary)' }}>Registration Successful</h2>
            <p className="text-[14px]" style={{ color: 'var(--text-secondary)' }}>{success}</p>
            <Link href={loginHref} className="inline-block mt-4 text-[14px] font-medium text-[var(--primary)] hover:underline">
              Go to login
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
      <div className="w-full max-w-[400px]">
        <div className="text-center mb-8">
          <h1 className="text-[28px] font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            MaverNote
          </h1>
          <p className="text-[14px] mt-2" style={{ color: 'var(--text-tertiary)' }}>
            Create your account
          </p>
        </div>

        <form onSubmit={handleSubmit} className="rounded-2xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-6 space-y-4" style={{ boxShadow: '0 2px 8px color-mix(in srgb, var(--text-primary) 6%, transparent)' }}>
          {error && (
            <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-[13px] text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2.5 text-[14px] outline-none focus:ring-2 focus:ring-[var(--primary)] transition-shadow"
              style={{ color: 'var(--text-primary)' }}
              placeholder="Your name"
            />
          </div>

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
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Password</label>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                className="w-full rounded-lg border border-[var(--border-color)] bg-[var(--background)] px-3 py-2.5 text-[14px] outline-none focus:ring-2 focus:ring-[var(--primary)] transition-shadow pr-10"
                style={{ color: 'var(--text-primary)' }}
                placeholder="Min. 6 characters"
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
              <UserPlus size={16} />
            )}
            {loading ? 'Creating...' : 'Create account'}
          </button>

          <p className="text-center text-[12px] leading-relaxed" style={{ color: 'var(--text-tertiary)' }}>
            By creating an account you agree to our{' '}
            <Link href="/privacy" className="text-[var(--primary)] hover:underline">
              Privacy Policy
            </Link>
            . We never sell your data or use it to train AI models.
          </p>

          <p className="text-center text-[13px]" style={{ color: 'var(--text-tertiary)' }}>
            Already have an account?{' '}
            <Link href={loginHref} className="font-medium text-[var(--primary)] hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={(
        <div className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
          <p className="text-[14px]" style={{ color: 'var(--text-tertiary)' }}>Loading…</p>
        </div>
      )}
    >
      <RegisterForm />
    </Suspense>
  );
}
