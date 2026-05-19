'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, XCircle } from 'lucide-react';
import { api } from '@/lib/api';

export default function VerifyEmailPage() {
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  const [message, setMessage] = useState('Verifying your email...');

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    if (!token) {
      queueMicrotask(() => {
        setStatus('error');
        setMessage('Verification link is missing a token.');
      });
      return;
    }
    api.auth.verifyEmail(token)
      .then(res => {
        setStatus('ok');
        setMessage(res.message || 'Email verified successfully.');
      })
      .catch(err => {
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Verification failed.');
      });
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
      <div className="w-full max-w-md rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-6 text-center">
        {status === 'loading' ? (
          <div className="mx-auto mb-4 w-8 h-8 rounded-full border-2 border-[var(--border-color)] border-t-[var(--primary)] animate-spin" />
        ) : status === 'ok' ? (
          <CheckCircle2 size={36} className="mx-auto mb-4 text-green-500" />
        ) : (
          <XCircle size={36} className="mx-auto mb-4 text-red-500" />
        )}
        <h1 className="text-lg font-bold text-mav-primary mb-2">Email Verification</h1>
        <p className="text-sm text-mav-secondary mb-5">{message}</p>
        <Link href="/login" className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[var(--primary)] text-white text-sm font-semibold">
          Continue
        </Link>
      </div>
    </main>
  );
}
