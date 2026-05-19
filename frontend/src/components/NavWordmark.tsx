export default function NavWordmark({ className = 'hidden sm:flex' }: { className?: string }) {
  return (
    <div className={`pointer-events-none absolute inset-x-0 ${className} justify-center`}>
      <span
        className="text-[11px] font-black tracking-[0.2em] uppercase select-none"
        style={{ color: 'var(--text-tertiary)' }}
      >
        MAVERNOTE
      </span>
    </div>
  );
}
