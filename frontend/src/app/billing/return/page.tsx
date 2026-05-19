'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { api } from '@/lib/api';

function PageContent() {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [message, setMessage] = useState('Confirming your payment with Windcave...');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('sessionId') || params.get('session_id') || '';
    const status = params.get('status') || '';
    if (!sessionId) {
      queueMicrotask(() => {
        setState('error');
        setMessage(status === 'cancelled' ? 'Checkout was cancelled.' : 'Missing Windcave session id.');
      });
      return;
    }
    api.billing.finalize(sessionId)
      .then(res => {
        if (res.payment.status === 'paid') {
          setState('ok');
          setMessage('Payment confirmed. Your subscription is active.');
        } else {
          setState('error');
          setMessage(`Payment status: ${res.payment.status}`);
        }
      })
      .catch(err => {
        setState('error');
        setMessage(err instanceof Error ? err.message : 'Payment confirmation failed.');
      });
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--background)] px-4">
      <div className="w-full max-w-md rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-6 text-center text-mav-primary">
        {state === 'loading' ? <Loader2 size={36} className="mx-auto mb-4 animate-spin text-[var(--primary)]" /> : state === 'ok' ? <CheckCircle2 size={36} className="mx-auto mb-4 text-green-500" /> : <XCircle size={36} className="mx-auto mb-4 text-red-500" />}
        <h1 className="text-lg font-bold mb-2">Billing</h1>
        <p className="text-sm text-mav-secondary mb-5">{message}</p>
        <Link href="/billing" className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[var(--primary)] text-white text-sm font-semibold">Back to Billing</Link>
      </div>
    </main>
  );
}

export default function BillingReturnPage() {
  return (
    <AuthGuard>
      <PageContent />
    </AuthGuard>
  );
}
