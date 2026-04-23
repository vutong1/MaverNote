import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'CEO',
  description: 'You are the CEO of your life, let\'s make great things happen.',
};

export default function CeoLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
