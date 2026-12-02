import { useId } from 'react';

// The OIMS icon: a rupee coin over rising bars (income going up) on a deep green tile.
export function OimsMark({ className = 'h-10 w-10' }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="OIMS">
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#12a091" />
          <stop offset="1" stopColor="#0b4440" />
        </linearGradient>
        <linearGradient id={`${id}-coin`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbd36b" />
          <stop offset="1" stopColor="#e9a423" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${id}-bg)`} />
      <rect x="11" y="42" width="8" height="8" rx="2" fill="#ffffff" opacity="0.55" />
      <rect x="22" y="38" width="8" height="12" rx="2" fill="#ffffff" opacity="0.75" />
      <rect x="33" y="34" width="8" height="16" rx="2" fill="#ffffff" opacity="0.95" />
      <rect x="9" y="52" width="46" height="2.5" rx="1.25" fill="#ffffff" opacity="0.35" />
      <circle cx="46" cy="22" r="12" fill={`url(#${id}-coin)`} />
      <circle cx="46" cy="22" r="9.2" fill="none" stroke="#b97d0c" strokeWidth="1" opacity="0.55" />
      <text
        x="46"
        y="26"
        textAnchor="middle"
        fontFamily="Arial, Helvetica, sans-serif"
        fontWeight="800"
        fontSize="11"
        fill="#0b4440"
      >
        Rs
      </text>
    </svg>
  );
}
