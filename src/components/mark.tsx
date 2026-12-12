import Link from "next/link";

export function Mark({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="8" cy="8" r="1.45" fill="currentColor" />
    </svg>
  );
}

export function Wordmark({ href = "/", onClick }: { href?: string; onClick?: () => void }) {
  const inner = (
    <>
      <Mark className="size-4 text-accent" />
      <span className="text-[13px] font-semibold tracking-[0.14em]">pulsedate</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="inline-flex items-center gap-2.5 text-text">
        {inner}
      </button>
    );
  }
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 text-text">
      {inner}
    </Link>
  );
}
