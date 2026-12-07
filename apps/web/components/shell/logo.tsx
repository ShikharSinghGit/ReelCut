export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id="reelai-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="none" stroke="url(#reelai-logo)" strokeWidth="2" />
      <path d="M12 10.5v11l9-5.5-9-5.5Z" fill="url(#reelai-logo)" />
    </svg>
  );
}
