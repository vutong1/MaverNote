import Link from 'next/link';

export default function NavWordmark() {
  return (
    <div className="fixed bottom-6 right-24 z-[9998] select-none pointer-events-auto">
      <Link href="/">
        <span
          className="text-[10px] font-black tracking-[0.2em] uppercase opacity-45 hover:opacity-100 transition-opacity cursor-pointer"
          style={{ color: 'var(--text-tertiary)' }}
        >
          MAVERNOTE
        </span>
      </Link>
    </div>
  );
}
