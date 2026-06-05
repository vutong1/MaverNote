'use client';

import { useState, useEffect, Suspense } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, UserPlus, CheckCircle } from 'lucide-react';
import '../landing.css';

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
      <div className="landing-page min-h-screen flex flex-col items-center justify-center relative py-12 px-4 overflow-hidden">
        {/* Background glow matching the landing page */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[350px] bg-[radial-gradient(ellipse_at_top,_var(--landing-purple-glow)_0%,_transparent_70%)] pointer-events-none z-0" />

        <div className="w-full max-w-[400px] text-center relative z-10">
          <div className="flex items-center justify-center gap-2.5 mb-8">
            <div className="w-9 h-9 rounded-xl bg-[var(--landing-purple)] flex items-center justify-center font-bold text-white shadow-[0_0_20px_var(--landing-purple-glow)]">
              M
            </div>
            <span className="text-xl font-bold tracking-tight text-[var(--landing-text-primary)]">
              MaverNote
            </span>
          </div>

          <div className="rounded-2xl border border-[var(--landing-border)] bg-[var(--landing-bg-card)] p-8 space-y-4 shadow-[0_8px_32px_rgba(0,0,0,0.4)] backdrop-blur-md">
            <CheckCircle size={48} className="mx-auto text-[var(--landing-green)]" />
            <h2 className="text-[18px] font-bold text-[var(--landing-text-primary)]">Registration Successful</h2>
            <p className="text-[14px] text-[var(--landing-text-secondary)]">{success}</p>
            <Link href={loginHref} className="inline-block mt-4 text-[14px] font-semibold text-[var(--landing-purple-light)] hover:underline">
              Go to login
            </Link>
          </div>
        </div>
      </div>
    );
  }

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
            Create your account
          </p>
        </div>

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
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--landing-text-muted)] mb-1.5">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-[var(--landing-border)] bg-[rgba(255,255,255,0.03)] px-3 py-2.5 text-[14px] outline-none text-[var(--landing-text-primary)] focus:border-[var(--landing-purple)] focus:ring-2 focus:ring-[var(--landing-purple-glow)] transition-all"
              placeholder="Your name"
            />
          </div>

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
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--landing-text-muted)] mb-1.5">Password</label>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                className="w-full rounded-lg border border-[var(--landing-border)] bg-[rgba(255,255,255,0.03)] px-3 py-2.5 text-[14px] outline-none text-[var(--landing-text-primary)] focus:border-[var(--landing-purple)] focus:ring-2 focus:ring-[var(--landing-purple-glow)] transition-all pr-10"
                placeholder="Min. 8 characters"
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
              <UserPlus size={16} />
            )}
            {loading ? 'Creating...' : 'Create account'}
          </button>

          <p className="text-center text-[12px] leading-relaxed text-[var(--landing-text-muted)]">
            By creating an account you agree to our{' '}
            <Link href="/privacy" className="font-medium text-[var(--landing-purple-light)] hover:underline">
              Privacy Policy
            </Link>
            . We never sell your data or use it to train AI models.
          </p>

          <p className="text-center text-[13px] text-[var(--landing-text-muted)]">
            Already have an account?{' '}
            <Link href={loginHref} className="font-semibold text-[var(--landing-purple-light)] hover:underline">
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
        <div className="landing-page min-h-screen flex items-center justify-center relative py-12 px-4 overflow-hidden">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[350px] bg-[radial-gradient(ellipse_at_top,_var(--landing-purple-glow)_0%,_transparent_70%)] pointer-events-none z-0" />
          <p className="text-[14px] text-[var(--landing-text-muted)] relative z-10">Loading…</p>
        </div>
      )}
    >
      <RegisterForm />
    </Suspense>
  );
}
