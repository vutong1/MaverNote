'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, CreditCard, RefreshCw, XCircle } from 'lucide-react';
import AuthGuard from '@/components/AuthGuard';
import { api, BillingPayment, BillingPlan, BillingSubscription } from '@/lib/api';
import { useWorkspace, getWorkspaceUrl } from '@/lib/workspace-context';

function fmtMoney(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format((Number(cents) || 0) / 100);
}

function features(plan: BillingPlan): string[] {
  if (Array.isArray(plan.features)) return plan.features;
  try {
    const parsed = JSON.parse(String(plan.features || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function PageContent() {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id || '';
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [subscription, setSubscription] = useState<BillingSubscription | null>(null);
  const [payments, setPayments] = useState<BillingPayment[]>([]);
  const [windcaveConfigured, setWindcaveConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [error, setError] = useState('');

  const canManage = currentWorkspace?.role === 'owner' || currentWorkspace?.role === 'admin';

  const load = useCallback(async () => {
    if (!workspaceId || !canManage) { setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const [planRes, subRes] = await Promise.all([
        api.billing.plans(),
        api.billing.subscription(workspaceId),
      ]);
      setPlans(planRes.plans);
      setSubscription(subRes.subscription);
      setPayments(subRes.payments);
      setWindcaveConfigured(subRes.windcaveConfigured);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load billing');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, canManage]);

  useEffect(() => { void load(); }, [load]);

  const currentPlan = useMemo(() => plans.find(p => p.id === subscription?.plan_id) || null, [plans, subscription]);

  const checkout = async (plan: BillingPlan) => {
    if (!workspaceId) return;
    setBusyPlan(plan.id);
    setError('');
    try {
      const res = await api.billing.checkout(workspaceId, plan.id);
      if (res.free) {
        await load();
        return;
      }
      window.location.href = res.checkout_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setBusyPlan(null);
    }
  };

  const cancel = async () => {
    if (!workspaceId || !confirm('Cancel this subscription?')) return;
    setError('');
    try {
      await api.billing.cancel(workspaceId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed');
    }
  };

  if (!canManage) {
    return (
      <div className="min-h-screen bg-[var(--background)] flex items-center justify-center p-6">
        <div className="text-center text-mav-primary">
          <CreditCard size={34} className="mx-auto mb-3 text-mav-tertiary" />
          <p className="font-semibold">Only workspace owners or admins can manage billing.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--background)] text-mav-primary">
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex items-center justify-between gap-4 mb-6 flex-wrap">
          <div className="flex items-center gap-3">
            <Link href={getWorkspaceUrl(currentWorkspace)} className="flex items-center gap-1.5 text-mav-secondary hover:text-[var(--primary)] text-sm font-medium">
              <ArrowLeft size={15} /> Back
            </Link>
            <div className="h-5 w-px bg-[var(--border-color)]" />
            <h1 className="text-xl font-bold flex items-center gap-2"><CreditCard size={20} className="text-[var(--primary)]" /> Billing</h1>
          </div>
          <button onClick={() => void load()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--border-color)] bg-[var(--card-bg-solid)] hover:bg-[var(--sidebar-hover)]">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {error && <div className="mb-5 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-500 text-sm">{error}</div>}
        {!windcaveConfigured && <div className="mb-5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-600 text-sm">Windcave is not configured. Paid checkout will be disabled until `WINDCAVE_USERNAME` and `WINDCAVE_API_KEY` are set.</div>}

        {loading ? (
          <div className="flex justify-center py-16"><div className="w-8 h-8 rounded-full border-2 border-[var(--border-color)] border-t-[var(--primary)] animate-spin" /></div>
        ) : (
          <>
            <section className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] p-5 mb-6">
              <p className="text-xs uppercase tracking-wider text-mav-tertiary font-semibold mb-1">Current subscription</p>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <h2 className="text-lg font-bold">{currentPlan?.name || subscription?.plan_name || 'No active plan'}</h2>
                  <p className="text-sm text-mav-secondary">
                    {subscription ? `${subscription.status}${subscription.current_period_end ? ` · renews/ends ${new Date(subscription.current_period_end).toLocaleDateString()}` : ''}` : 'Choose a plan to start.'}
                  </p>
                </div>
                {subscription && subscription.status !== 'cancelled' && (
                  <button onClick={cancel} className="px-3 py-2 rounded-lg border border-red-500/20 text-red-500 text-sm font-semibold hover:bg-red-500/10">Cancel</button>
                )}
              </div>
            </section>

            <section className="grid grid-cols-1 md:grid-cols-3 2xl:grid-cols-4 gap-4 mb-6">
              {plans.map(plan => {
                const active = subscription?.plan_id === plan.id && subscription.status !== 'cancelled';
                const paid = plan.amount_cents > 0;
                return (
                  <div key={plan.id} className={`rounded-xl border p-5 bg-[var(--card-bg-solid)] ${active ? 'border-[var(--primary)]' : 'border-[var(--border-color)]'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-bold text-lg">{plan.name}</h3>
                        <p className="text-sm text-mav-secondary mt-1">{plan.description}</p>
                      </div>
                      {active && <CheckCircle2 size={20} className="text-green-500 shrink-0" />}
                    </div>
                    <div className="mt-4">
                      <span className="text-3xl font-bold">{fmtMoney(plan.amount_cents, plan.currency)}</span>
                      <span className="text-sm text-mav-tertiary">/{plan.interval}</span>
                    </div>
                    <ul className="mt-4 space-y-2">
                      {features(plan).map(item => (
                        <li key={item} className="flex items-center gap-2 text-sm text-mav-secondary"><CheckCircle2 size={14} className="text-green-500" /> {item}</li>
                      ))}
                    </ul>
                    <button
                      disabled={active || busyPlan === plan.id || (paid && !windcaveConfigured)}
                      onClick={() => void checkout(plan)}
                      className="mt-5 w-full px-4 py-2 rounded-lg bg-[var(--primary)] text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {busyPlan === plan.id ? 'Starting...' : active ? 'Current plan' : paid ? 'Checkout with Windcave' : 'Start trial'}
                    </button>
                  </div>
                );
              })}
            </section>

            <section className="rounded-xl border border-[var(--border-color)] bg-[var(--card-bg-solid)] overflow-hidden">
              <div className="p-4 border-b border-[var(--border-color)] flex items-center gap-2 font-bold"><CreditCard size={17} /> Recent payments</div>
              {payments.length === 0 ? (
                <div className="p-8 text-center text-sm text-mav-tertiary">No payments yet.</div>
              ) : (
                <div className="divide-y divide-[var(--border-color)]">
                  {payments.map(payment => (
                    <div key={payment.id} className="p-4 flex items-center justify-between gap-4 text-sm">
                      <div>
                        <p className="font-semibold">{fmtMoney(payment.amount_cents, payment.currency)}</p>
                        <p className="text-xs text-mav-tertiary">{payment.merchant_reference}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {payment.status === 'paid' ? <CheckCircle2 size={15} className="text-green-500" /> : payment.status === 'failed' ? <XCircle size={15} className="text-red-500" /> : null}
                        <span className="capitalize">{payment.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

export default function BillingPage() {
  return (
    <AuthGuard>
      <PageContent />
    </AuthGuard>
  );
}
