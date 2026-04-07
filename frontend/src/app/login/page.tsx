'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Eye, EyeOff, LogIn } from 'lucide-react';

export default function LoginPage() {
  const { login, user, loading: authLoading } = useAuth();
  const router = useRouter();

  // Already logged in → redirect to dashboard
  useEffect(() => {
    if (!authLoading && user) router.replace('/');
  }, [user, authLoading, router]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      router.push('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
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
            Sign in to your account
          </p>
        </div>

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
            <label className="block text-[12px] font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>Password</label>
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
            <Link href="/register" className="font-medium text-[var(--primary)] hover:underline">
              Register
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
