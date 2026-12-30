import { useId } from 'react';

export function BrandLogo({
  size = 24,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const bgId = `tradar-bg-${uid}`;
  const ringId = `tradar-ring-${uid}`;
  const sweepId = `tradar-sweep-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1B212E" />
          <stop offset="100%" stopColor="#0F131A" />
        </linearGradient>
        <linearGradient id={sweepId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F2A359" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#D96B43" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F2A359" />
          <stop offset="100%" stopColor="#D96B43" />
        </linearGradient>
      </defs>

      <rect width="512" height="512" rx="116" fill={`url(#${bgId})`} />
      <rect
        x="22"
        y="22"
        width="468"
        height="468"
        rx="96"
        fill="none"
        stroke="#F7F3EC"
        strokeOpacity="0.1"
        strokeWidth="6"
      />
      <g transform="translate(256 256)" fill="none">
        <circle r="138" stroke={`url(#${ringId})`} strokeOpacity="0.45" strokeWidth="14" />
        <path d="M 0 0 L 97 -97 A 138 138 0 0 0 -110 -84 Z" fill={`url(#${sweepId})`} />
        <path
          d="M 122 -64 A 138 138 0 0 0 -97 -97"
          stroke={`url(#${ringId})`}
          strokeWidth="18"
          strokeLinecap="round"
        />
        <circle cx="98" cy="-98" r="24" fill="#46C28E" fillOpacity="0.28" />
        <circle cx="98" cy="-98" r="12" fill="#46C28E" />
        <rect x="-72" y="-52" width="144" height="32" rx="16" fill="#F7F3EC" />
        <rect x="-17" y="-52" width="34" height="128" rx="17" fill="#F7F3EC" />
        <circle cx="0" cy="-36" r="6" fill="#D96B43" />
      </g>
    </svg>
  );
}
