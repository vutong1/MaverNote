/**
 * Distinct categorical colors for Recharts (bar segments, treemap tiles).
 * Chosen for contrast against light and dark card backgrounds (WCAG-inspired, not strict AA on every pair).
 */
export const CHART_CATEGORICAL_FILLS = [
  '#1a73e8',
  '#e8710a',
  '#129e5b',
  '#d93025',
  '#9334e6',
  '#00838f',
  '#c2185b',
  '#5f6368',
  '#3949ab',
  '#f9ab00',
  '#00695c',
  '#ad1457',
] as const;

export function chartFillByIndex(index: number): string {
  return CHART_CATEGORICAL_FILLS[index % CHART_CATEGORICAL_FILLS.length];
}
