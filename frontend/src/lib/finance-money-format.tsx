'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';

/** ISO 4217 codes supported for display (amounts in DB stay numeric; this is presentation only). */
export const FINANCE_DISPLAY_CURRENCIES = [
  { code: 'USD', label: 'US Dollar (USD)', short: 'USD' },
  { code: 'VND', label: 'Vietnamese đồng (VND)', short: 'VND' },
  { code: 'EUR', label: 'Euro (EUR)', short: 'EUR' },
  { code: 'GBP', label: 'British pound (GBP)', short: 'GBP' },
  { code: 'JPY', label: 'Japanese yen (JPY)', short: 'JPY' },
] as const;

export type FinanceDisplayCurrencyCode = (typeof FINANCE_DISPLAY_CURRENCIES)[number]['code'];

const ALLOWED = new Set<string>(FINANCE_DISPLAY_CURRENCIES.map((c) => c.code));

/** Locale hints for Intl (symbol position/grouping differs per region). */
const LOCALE_BY_CODE: Record<string, string> = {
  USD: 'en-US',
  VND: 'vi-VN',
  EUR: 'fr-FR',
  GBP: 'en-GB',
  JPY: 'ja-JP',
};

const ZERO_DECIMAL = new Set(['VND', 'JPY']);

export function normalizeFinanceCurrencyCode(raw: string | undefined | null): FinanceDisplayCurrencyCode {
  const u = String(raw || 'USD').trim().toUpperCase();
  return (ALLOWED.has(u) ? u : 'USD') as FinanceDisplayCurrencyCode;
}

export function formatFinanceMoney(amount: number, currencyCode: string): string {
  const code = normalizeFinanceCurrencyCode(currencyCode);
  const locale = LOCALE_BY_CODE[code] ?? 'en-US';
  const digits = ZERO_DECIMAL.has(code) ? 0 : 2;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: code,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount);
}

type Ctx = (n: number) => string;

const FinanceMoneyFormatContext = createContext<Ctx>((n) => formatFinanceMoney(n, 'USD'));

export function FinanceMoneyFormatProvider({
  currencyCode,
  children,
}: {
  currencyCode: string;
  children: ReactNode;
}) {
  const value = useMemo(() => {
    const code = normalizeFinanceCurrencyCode(currencyCode);
    return (n: number) => formatFinanceMoney(n, code);
  }, [currencyCode]);
  return <FinanceMoneyFormatContext.Provider value={value}>{children}</FinanceMoneyFormatContext.Provider>;
}

export function useFinanceMoneyFormat(): Ctx {
  return useContext(FinanceMoneyFormatContext);
}
